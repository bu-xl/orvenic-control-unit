import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { x25519 } from '@noble/curves/ed25519.js';
import { describe, expect, it } from 'vitest';
import {
  acceptPhone,
  Action,
  bytesToHex,
  clientFinish,
  clientHello,
  connectAsPhone,
  decodeQr,
  deriveKeys,
  encodeQr,
  fromRecoveryCode,
  HandshakeError,
  hexToBytes,
  keyFromPassphrase,
  memoryPair,
  Methods,
  newIdentity,
  openBlob,
  QrError,
  randomBytes,
  relayTransport,
  RpcError,
  sealBlob,
  serverAccept,
  Session,
  signProof,
  toBase64,
  toRecoveryCode,
  verifyProof,
  type ComputerState,
  type QrPayload,
} from '../src';

const fill = (b: number) => new Uint8Array(32).fill(b);
const state: ComputerState = {
  outputs: [{ id: 'spk', name: '스피커', kind: 'speaker', connected: true }],
  defaultOutputId: 'spk',
  volume: 40,
  muted: false,
  micMuted: false,
  apps: [],
  canSwitchOutput: true,
  checkedAt: 1,
};

function setup() {
  const pc = newIdentity();
  const phone = newIdentity();
  const paired = new Map<string, string>();
  let nonce: Uint8Array | undefined = randomBytes(32);
  const server = (t: ReturnType<typeof memoryPair>[0]) =>
    acceptPhone(t, {
      identity: pc,
      deviceId: 'pc-1',
      lookupPhone: (id) => paired.get(id),
      pairingNonce: () => nonce,
      onPaired: (p) => {
        paired.set(p.id, p.pubkey);
        nonce = undefined; // 1회용
      },
    });
  return { pc, phone, paired, server, getNonce: () => nonce };
}

describe('스키마', () => {
  it('정의되지 않은 동작과 범위를 벗어난 값을 거부한다', () => {
    expect(Action.safeParse({ type: 'shell.exec', cmd: 'rm -rf /' }).success).toBe(false);
    expect(Action.safeParse({ type: 'audio.setVolume', computerId: 'pc', volume: 140 }).success).toBe(false);
    expect(Action.safeParse({ type: 'light.set', target: { kind: 'group', id: 'g' }, patch: {} }).success).toBe(false);
    expect(Action.safeParse({ type: 'audio.setVolume', computerId: 'pc', volume: 25 }).success).toBe(true);
  });

  it('요청 목록에 셸·파일 실행 통로가 없고 Hue 대리 요청은 조명 리소스로 제한된다', () => {
    expect(Object.keys(Methods).some((m) => /exec|shell|run|file/.test(m))).toBe(false);
    const proxy = Methods['hue.proxy'].p;
    expect(proxy.safeParse({ bridgeId: 'b', method: 'GET', path: '/clip/v2/resource/light' }).success).toBe(true);
    expect(proxy.safeParse({ bridgeId: 'b', method: 'GET', path: '/api/config' }).success).toBe(false);
    expect(proxy.safeParse({ bridgeId: 'b', method: 'PUT', path: '/clip/v2/resource/light/../../x' }).success).toBe(false);
  });
});

describe('QR', () => {
  const payload: QrPayload = {
    v: 1,
    id: 'pc-1',
    name: '작업용 PC',
    platform: 'windows',
    ips: ['192.168.0.12'],
    port: 47811,
    nonce: bytesToHex(fill(5)),
    pub: bytesToHex(fill(6)),
    exp: 60_000,
  };

  it('인코딩한 값을 그대로 복원한다', () => {
    expect(decodeQr(encodeQr(payload), 59_999)).toEqual(payload);
  });

  it('60초가 지난 QR과 형식이 다른 문자열을 거부한다', () => {
    expect(() => decodeQr(encodeQr(payload), 60_000)).toThrow(new QrError('expired'));
    expect(() => decodeQr('https://example.com', 0)).toThrow(new QrError('invalid'));
    expect(() => decodeQr('orvenic://pair?d=AAAA', 0)).toThrow(new QrError('invalid'));
  });
});

describe('핸드셰이크', () => {
  it('QR nonce를 아는 폰만 페어링되고 이후에는 nonce 없이 재접속한다', async () => {
    const s = setup();
    const nonce = s.getNonce()!;
    const [a, b] = memoryPair();
    const serverSide = s.server(b);
    const peer = await connectAsPhone(a, {
      identity: s.phone,
      phoneId: 'phone-1',
      phoneName: '내 폰',
      computerId: 'pc-1',
      computerPub: bytesToHex(s.pc.public),
      pairingNonce: nonce,
    });
    (await serverSide).peer.onRequest = async () => state;
    expect(s.paired.size).toBe(0); // 첫 암호 프레임 전에는 등록하지 않는다
    expect(await peer.call('state.get', {})).toEqual(state);
    expect(s.paired.get('phone-1')).toBe(bytesToHex(s.phone.public));
    expect(s.getNonce()).toBeUndefined();

    const [c, d] = memoryPair();
    const again = s.server(d);
    const peer2 = await connectAsPhone(c, {
      identity: s.phone,
      phoneId: 'phone-1',
      phoneName: '내 폰',
      computerId: 'pc-1',
      computerPub: bytesToHex(s.pc.public),
    });
    (await again).peer.onRequest = async () => state;
    expect(await peer2.call('state.get', {})).toEqual(state);
  });

  it('nonce가 틀린 폰은 등록되지 않고 연결이 끊긴다', async () => {
    const s = setup();
    const [a, b] = memoryPair();
    const serverSide = s.server(b);
    const peer = await connectAsPhone(a, {
      identity: s.phone,
      phoneId: 'intruder',
      phoneName: 'x',
      computerId: 'pc-1',
      computerPub: bytesToHex(s.pc.public),
      pairingNonce: randomBytes(32),
    });
    (await serverSide).peer.onRequest = async () => state;
    await expect(peer.call('state.get', {})).rejects.toMatchObject({ code: 'disconnected' });
    expect(s.paired.size).toBe(0);
  });

  it('등록되지 않은 폰의 재접속과 페어링 창이 닫힌 뒤의 페어링을 거부한다', async () => {
    const s = setup();
    const hello = clientHello({ identity: s.phone, phoneId: 'p', phoneName: 'p', deviceId: 'pc-1', mode: 'resume' });
    const base = { identity: s.pc, deviceId: 'pc-1', lookupPhone: () => undefined, pairingNonce: undefined };
    expect(() => serverAccept({ ...base, hello: hello.msg })).toThrow(new HandshakeError('unknown_phone'));
    const pair = clientHello({ identity: s.phone, phoneId: 'p', phoneName: 'p', deviceId: 'pc-1', mode: 'pair' });
    expect(() => serverAccept({ ...base, hello: pair.msg })).toThrow(new HandshakeError('pairing_closed'));
    // 다른 PC용으로 서명한 hello를 가져다 쓰는 것도 거부
    const other = clientHello({ identity: s.phone, phoneId: 'p', phoneName: 'p', deviceId: 'pc-2', mode: 'pair' });
    expect(() => serverAccept({ ...base, pairingNonce: fill(1), hello: other.msg })).toThrow(
      new HandshakeError('bad_signature'),
    );
  });

  it('가짜 PC(다른 식별키)의 welcome을 폰이 거부한다', () => {
    const s = setup();
    const fake = newIdentity();
    const hello = clientHello({ identity: s.phone, phoneId: 'p', phoneName: 'p', deviceId: 'pc-1', mode: 'pair' });
    const accepted = serverAccept({
      identity: fake,
      deviceId: 'pc-1',
      hello: hello.msg,
      lookupPhone: () => undefined,
      pairingNonce: fill(1),
    });
    expect(() =>
      clientFinish({
        hello,
        identity: s.phone,
        welcome: accepted.welcome,
        deviceId: 'pc-1',
        serverPub: bytesToHex(s.pc.public),
        pairingNonce: fill(1),
      }),
    ).toThrow(new HandshakeError('bad_signature'));
  });

  it('같은 프레임을 두 번 넣으면 복호화가 실패한다(재전송 방지)', () => {
    const tx = new Session(fill(1), fill(2));
    const rx = new Session(fill(2), fill(1));
    const frame = tx.seal(new TextEncoder().encode('volume=30'));
    expect(new TextDecoder().decode(rx.open(frame))).toBe('volume=30');
    expect(() => rx.open(frame)).toThrow();
  });

  it('Rust 구현과 맞추는 고정 벡터가 바뀌지 않았다', () => {
    const phone = newIdentity(fill(1));
    const pc = newIdentity(fill(2));
    const hello = clientHello({
      identity: phone,
      phoneId: 'phone-1',
      phoneName: '테스트 폰',
      deviceId: 'pc-1',
      mode: 'pair',
      ephSecret: fill(3),
    });
    const accepted = serverAccept({
      identity: pc,
      deviceId: 'pc-1',
      hello: hello.msg,
      lookupPhone: () => undefined,
      pairingNonce: fill(5),
      ephSecret: fill(4),
    });
    const keys = deriveKeys({
      shared: x25519.getSharedSecret(fill(3), hexToBytes(accepted.welcome.eph)),
      psk: fill(5),
      clientEph: hexToBytes(hello.msg.eph),
      serverEph: hexToBytes(accepted.welcome.eph),
      clientIdPub: phone.public,
      serverIdPub: pc.public,
    });
    const plaintext = '{"k":"req","id":"1","m":"state.get","p":{}}';
    const vector = {
      note: '테스트 전용 고정 값. 실제 키가 아니다.',
      clientIdSecret: bytesToHex(fill(1)),
      serverIdSecret: bytesToHex(fill(2)),
      clientEphSecret: bytesToHex(fill(3)),
      serverEphSecret: bytesToHex(fill(4)),
      nonce: bytesToHex(fill(5)),
      hello: hello.msg,
      welcome: accepted.welcome,
      c2s: bytesToHex(keys.c2s),
      s2c: bytesToHex(keys.s2c),
      plaintext,
      frame0: toBase64(new Session(keys.c2s, keys.s2c).seal(new TextEncoder().encode(plaintext))),
    };
    const file = resolve(dirname(fileURLToPath(import.meta.url)), '../fixtures/handshake-vector.json');
    if (!existsSync(file) || process.env.UPDATE_VECTOR) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(vector, null, 2) + '\n');
    }
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(vector);
    // 서버가 만든 세션으로 같은 프레임이 풀린다
    expect(new TextDecoder().decode(accepted.session.open(Uint8Array.from(atob(vector.frame0), (c) => c.charCodeAt(0))))).toBe(plaintext);
  });
});

describe('요청·응답', () => {
  async function link() {
    const s = setup();
    const [a, b] = memoryPair();
    const serverSide = s.server(b);
    const phonePeer = await connectAsPhone(a, {
      identity: s.phone,
      phoneId: 'phone-1',
      phoneName: '내 폰',
      computerId: 'pc-1',
      computerPub: bytesToHex(s.pc.public),
      pairingNonce: s.getNonce(),
    });
    return { phonePeer, pcPeer: (await serverSide).peer };
  }

  it('잘못된 인자는 bad_request, 처리 중 오류는 코드만 전달한다', async () => {
    const { phonePeer, pcPeer } = await link();
    pcPeer.onRequest = async (m) => {
      if (m === 'audio.setOutput') throw new RpcError('output_unavailable', 'C:\\secret\\path');
      return {};
    };
    await expect(phonePeer.call('audio.setVolume', { volume: 999 })).rejects.toMatchObject({ code: 'bad_request' });
    const err = await phonePeer.call('audio.setOutput', { outputId: 'hs' }).catch((e: RpcError) => e);
    expect(err).toMatchObject({ code: 'output_unavailable', message: 'output_unavailable' });
  });

  it('PC가 폰에 조명 요청을 보낼 수 있고 응답이 없으면 timeout, 끊기면 disconnected', async () => {
    const { phonePeer, pcPeer } = await link();
    phonePeer.onRequest = async (m) => {
      if (m === 'light.set') return { verified: true };
      return new Promise(() => {});
    };
    await phonePeer.call('state.get', {}, { timeoutMs: 20 }).catch(() => {}); // 세션 인증
    expect(await pcPeer.call('light.set', { remoteId: 'l1', patch: { on: true } })).toEqual({ verified: true });
    await expect(pcPeer.call('light.get', { remoteId: 'l1' }, { timeoutMs: 20 })).rejects.toMatchObject({ code: 'timeout' });
    const hanging = pcPeer.call('light.get', { remoteId: 'l1' });
    phonePeer.close();
    await expect(hanging).rejects.toMatchObject({ code: 'disconnected' });
    await expect(pcPeer.call('light.get', { remoteId: 'l1' })).rejects.toMatchObject({ code: 'disconnected' });
  });

  it('릴레이 봉투를 거쳐도 같은 핸드셰이크가 성립하고 릴레이는 암호문만 본다', async () => {
    const s = setup();
    const [phoneWs, relayA] = memoryPair();
    const [pcWs, relayB] = memoryPair();
    const seen: string[] = [];
    // 릴레이 흉내: {to,d} → {from,d}
    relayA.onText = (raw) => {
      seen.push(raw);
      relayB.send(JSON.stringify({ from: 'phone-1', d: JSON.parse(raw).d }));
    };
    relayB.onText = (raw) => {
      seen.push(raw);
      relayA.send(JSON.stringify({ from: 'pc-1', d: JSON.parse(raw).d }));
    };
    const serverSide = s.server(relayTransport(pcWs, 'phone-1'));
    const peer = await connectAsPhone(relayTransport(phoneWs, 'pc-1'), {
      identity: s.phone,
      phoneId: 'phone-1',
      phoneName: '내 폰',
      computerId: 'pc-1',
      computerPub: bytesToHex(s.pc.public),
      pairingNonce: s.getNonce(),
    });
    (await serverSide).peer.onRequest = async () => state;
    expect(await peer.call('state.get', {})).toEqual(state);
    expect(seen.join('')).not.toContain('state.get');
    expect(seen.join('')).not.toContain('스피커');
  });
});

describe('요금제 증명과 백업 암호화', () => {
  it('서명한 폰의 공개키로만, 만료 전에만 인정된다', () => {
    const phone = newIdentity();
    const proof = signProof(phone, { tier: 'pro', phoneId: 'phone-1', issuedAt: 0, expiresAt: 1000 });
    expect(verifyProof(proof, bytesToHex(phone.public), 999)).toBe('pro');
    expect(verifyProof(proof, bytesToHex(phone.public), 1000)).toBeNull();
    expect(verifyProof({ ...proof, tier: 'cloud' }, bytesToHex(phone.public), 0)).toBeNull();
    expect(verifyProof(proof, bytesToHex(newIdentity().public), 0)).toBeNull();
  });

  it('백업은 키가 맞아야 열리고 복구 코드는 오타 문자(O·I·L)를 받아 준다', () => {
    const key = randomBytes(32);
    const blob = sealBlob(key, '{"presets":["게임 시작"]}');
    expect(blob).not.toContain('presets');
    expect(openBlob(key, blob)).toBe('{"presets":["게임 시작"]}');
    expect(() => openBlob(randomBytes(32), blob)).toThrow();

    const code = toRecoveryCode(key);
    expect(code).toMatch(/^([0-9A-Z]{4}-){12}[0-9A-Z]{4}$/);
    expect(fromRecoveryCode(code)).toEqual(key);
    expect(fromRecoveryCode(code.toLowerCase().replace(/0/g, 'o').replace(/1/g, 'l'))).toEqual(key);
    expect(() => fromRecoveryCode('ABCD')).toThrow();
  });

  it('암호에서 만든 키는 같은 salt에서만 같다', () => {
    const salt = fill(9).subarray(0, 16);
    expect(keyFromPassphrase('책상 조명', salt)).toEqual(keyFromPassphrase('책상 조명', salt));
    expect(keyFromPassphrase('책상 조명', salt)).not.toEqual(keyFromPassphrase('책상 조명', fill(8).subarray(0, 16)));
  });
});
