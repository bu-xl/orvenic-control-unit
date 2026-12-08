/**
 * 폰(TypeScript 클라이언트) ↔ PC(Rust 허브)를 실제 소켓으로 이어 본다.
 * 두 언어로 따로 구현한 OCU1 프로토콜이 같은 뜻으로 동작하는지 확인하는 유일한 테스트다.
 * 허브는 `src-tauri/examples/hub.rs`(창 없는 실행 파일)를 띄워 쓴다. 처음에는 Rust를 컴파일하느라 오래 걸린다.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ComputerState,
  connectAsPhone,
  decodeQr,
  HandshakeError,
  hexToBytes,
  newIdentity,
  openWebSocket,
  RpcError,
  signProof,
  type FavoritesBundle,
  type Peer,
  type QrPayload,
} from '@orvenic/protocol';

const PHONE = { phoneId: 'e2e-phone', phoneName: 'E2E Phone' };

/** 허브 프로세스의 표준 출력을 `이름 JSON` 줄 단위로 읽고, 표준 입력으로 명령을 보낸다. */
class HubProcess {
  private lines: { tag: string; body: unknown }[] = [];
  private waiters: { match: (line: { tag: string; body: unknown }) => boolean; resolve: (body: unknown) => void }[] = [];
  private stderr = '';

  constructor(private child: ChildProcessWithoutNullStreams) {
    createInterface({ input: child.stdout }).on('line', (text) => {
      const space = text.indexOf(' ');
      if (space < 0) return;
      const line = { tag: text.slice(0, space), body: JSON.parse(text.slice(space + 1)) as unknown };
      const waiter = this.waiters.findIndex((w) => w.match(line));
      if (waiter >= 0) this.waiters.splice(waiter, 1)[0]!.resolve(line.body);
      else this.lines.push(line);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      this.stderr = (this.stderr + chunk.toString()).slice(-4000);
    });
  }

  /** 이미 나온 줄도 포함해 조건에 맞는 첫 줄을 기다린다. */
  next(tag: string, match: (body: unknown) => boolean = () => true, timeoutMs = 10_000): Promise<unknown> {
    const test = (line: { tag: string; body: unknown }) => line.tag === tag && match(line.body);
    const seen = this.lines.findIndex(test);
    if (seen >= 0) return Promise.resolve(this.lines.splice(seen, 1)[0]!.body);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`hub did not print ${tag} in ${timeoutMs}ms\n${this.stderr}`)), timeoutMs);
      this.waiters.push({
        match: test,
        resolve: (body) => {
          clearTimeout(timer);
          resolve(body);
        },
      });
    });
  }

  event(name: string): Promise<unknown> {
    return this.next('EVENT', (body) => (body as { event: string }).event === name);
  }

  async ask(command: string, tag: string): Promise<unknown> {
    this.child.stdin.write(`${command}\n`);
    return this.next(tag);
  }

  stop(): void {
    this.child.stdin.end();
    this.child.kill();
  }
}

let hub: HubProcess;
let port: number;
const identity = newIdentity();
const open: Peer[] = [];

async function freshQr(): Promise<QrPayload> {
  const reply = (await hub.ask('pair', 'QR')) as { Ok?: { qr: string }; Err?: string };
  if (!reply.Ok) throw new Error(`pairing_start failed: ${reply.Err}`);
  return decodeQr(reply.Ok.qr, Date.now());
}

async function connect(qr: QrPayload, pair: boolean, who = identity, phoneId = PHONE.phoneId): Promise<Peer> {
  // QR의 주소 대신 루프백으로 붙는다(CI 러너에는 LAN 주소가 없을 수 있다). 검증하는 것은 주소가 아니라 키다.
  const transport = await openWebSocket(`ws://127.0.0.1:${port}`);
  const peer = await connectAsPhone(transport, {
    identity: who,
    phoneId,
    phoneName: PHONE.phoneName,
    computerId: qr.id,
    computerPub: qr.pub,
    pairingNonce: pair ? hexToBytes(qr.nonce) : undefined,
  });
  open.push(peer);
  return peer;
}

const rejection = (work: Promise<unknown>) => work.then(() => null, (err: unknown) => err);

describe('phone (TypeScript) ↔ desktop hub (Rust)', () => {
  let qr: QrPayload;
  let phone: Peer;

  beforeAll(async () => {
    const child = spawn('cargo', ['run', '--quiet', '--example', 'hub'], {
      cwd: fileURLToPath(new URL('../src-tauri', import.meta.url)),
      env: { ...process.env, PATH: `${process.env.PATH ?? ''}${delimiter}${join(homedir(), '.cargo', 'bin')}` },
    });
    hub = new HubProcess(child);
    const ready = (await hub.next('READY', () => true, 590_000)) as { port: number };
    port = ready.port;
    expect(port).toBeGreaterThan(0);
  });

  afterAll(() => {
    open.forEach((peer) => peer.close());
    hub?.stop();
  });

  it('QR로 페어링하면 폰이 등록된다', async () => {
    qr = await freshQr();
    expect(qr.id).toBe('e2e-desktop');
    phone = await connect(qr, true);
    // 폰은 첫 암호 프레임이 확인된 뒤에야 등록된다.
    const state = ComputerState.parse(await phone.call('state.get', {}));
    expect(state.apps).toEqual([{ id: 'listed-app', name: 'Listed App', kind: 'url' }]);
    const phones = (await hub.ask('phones', 'PHONES')) as { id: string; online: boolean }[];
    expect(phones).toMatchObject([{ id: PHONE.phoneId, online: true }]);
  });

  it('한 번 쓴 QR은 다른 폰이 다시 쓸 수 없다', async () => {
    const err = await rejection(connect(qr, true, newIdentity(), 'e2e-intruder'));
    expect(err).toBeInstanceOf(HandshakeError);
  });

  it('현재 값과 같은 볼륨을 다시 보내도 상태가 바뀌지 않는다', async () => {
    const before = ComputerState.parse(await phone.call('state.get', {}));
    // 소리 장치가 없는 CI 러너에서는 볼륨을 쓸 수 없다. 그 경우 오류 코드가 약속대로인지만 본다.
    if (before.defaultOutputId === null) {
      const err = await rejection(phone.call('audio.setVolume', { volume: 30 }, { op: 'e2e-vol' }));
      expect(err).toBeInstanceOf(RpcError);
      expect((err as RpcError).code).toBe('output_unavailable');
      return;
    }
    // HDMI·에어플레이처럼 소프트웨어 볼륨이 없는 출력이면 약속된 오류 코드인지만 본다.
    const set = await phone.call('audio.setVolume', { volume: before.volume }, { op: 'e2e-vol' }).catch((err: unknown) => err);
    if (set instanceof RpcError) return void expect(set.code).toBe('unsupported');
    const after = ComputerState.parse(await phone.call('state.get', {}));
    expect(after.volume).toBe(before.volume);
  });

  it('등록하지 않은 앱은 실행을 거부한다', async () => {
    const err = await rejection(phone.call('app.launch', { appId: 'not-registered' }, { op: 'e2e-app' }));
    expect(err).toBeInstanceOf(RpcError);
    expect((err as RpcError).code).toBe('not_allowed');
  });

  it('즐겨찾기 묶음을 받아 화면에 알린다', async () => {
    const bundle: FavoritesBundle = { presets: [], lights: [], groups: [], bridges: [], automations: [], fromPhoneId: PHONE.phoneId, sentAt: Date.now() };
    await phone.call('favorites.put', bundle);
    const event = (await hub.event('favorites')) as { payload: FavoritesBundle };
    expect(event.payload.fromPhoneId).toBe(PHONE.phoneId);
  });

  it('폰이 서명한 요금제만 받아들인다', async () => {
    const claim = { tier: 'pro' as const, phoneId: PHONE.phoneId, issuedAt: Date.now(), expiresAt: Date.now() + 3_600_000 };
    const forged = signProof(newIdentity(), claim);
    const err = await rejection(phone.call('entitlement.put', forged));
    expect(err).toBeInstanceOf(RpcError);
    expect(await hub.ask('entitlement', 'ENTITLEMENT')).toBeNull();

    await phone.call('entitlement.put', signProof(identity, claim));
    expect(await hub.ask('entitlement', 'ENTITLEMENT')).toMatchObject({ tier: 'pro' });
  });

  it('PC가 폰에 조명 제어를 부탁하고 결과를 돌려받는다', async () => {
    const seen: unknown[] = [];
    phone.onRequest = async (method, params) => {
      seen.push({ method, params });
      return { verified: true };
    };
    expect(await hub.ask('light', 'LIGHT')).toEqual({ Ok: { verified: true } });
    expect(seen).toEqual([{ method: 'light.set', params: { remoteId: 'ble-1', patch: { on: true } } }]);
  });

  it('등록된 폰은 QR 없이 다시 붙고, 모르는 폰은 거절된다', async () => {
    phone.close();
    const again = await connect(qr, false);
    ComputerState.parse(await again.call('state.get', {}));

    const err = await rejection(connect(qr, false, newIdentity(), 'e2e-stranger'));
    expect(err).toBeInstanceOf(HandshakeError);
    expect((err as HandshakeError).code).toBe('unknown_phone');
  });
});
