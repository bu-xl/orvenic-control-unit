import {
  clientFinish,
  clientHello,
  fromBase64,
  HandshakeError,
  serverAccept,
  toBase64,
  type HelloMsg,
  type Identity,
  type Session,
  type WelcomeMsg,
} from './crypto';
import { Methods, RpcError, RpcMessage, type EventName, type MethodName, type Params, type Result } from './wire';

/** 텍스트 프레임을 주고받는 통로. WebSocket, 릴레이, 테스트용 메모리 연결이 모두 이 모양이다. */
export interface Transport {
  send(text: string): void;
  close(): void;
  onText: (text: string) => void;
  onClose: () => void;
}

export function openWebSocket(url: string, timeoutMs = 4000): Promise<Transport> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const t: Transport = {
      send: (text) => ws.send(text),
      close: () => ws.close(),
      onText: () => {},
      onClose: () => {},
    };
    const timer = setTimeout(() => {
      ws.close();
      reject(new RpcError('disconnected', 'connect timeout'));
    }, timeoutMs);
    ws.onopen = () => {
      clearTimeout(timer);
      resolve(t);
    };
    ws.onerror = () => {
      clearTimeout(timer);
      reject(new RpcError('disconnected', 'connect failed'));
    };
    ws.onmessage = (ev) => t.onText(String(ev.data));
    ws.onclose = () => t.onClose();
  });
}

/**
 * 릴레이 서버를 거치는 통로. 릴레이는 `{to, d}`를 받아 상대에게 `{from, d}`로 넘기기만 한다.
 * d 안의 내용은 OCU1 핸드셰이크와 암호 프레임이라 릴레이가 읽을 수 없다.
 */
export function relayTransport(relay: Transport, peerId: string): Transport {
  const t: Transport = {
    send: (text) => relay.send(JSON.stringify({ to: peerId, d: text })),
    close: () => relay.close(),
    onText: () => {},
    onClose: () => {},
  };
  relay.onText = (raw) => {
    let msg: { from?: unknown; d?: unknown; t?: unknown; to?: unknown };
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.t === 'offline' && msg.to === peerId) t.onClose();
    else if (msg.from === peerId && typeof msg.d === 'string') t.onText(msg.d);
  };
  relay.onClose = () => t.onClose();
  return t;
}

type Handler = (m: MethodName, p: unknown, op: string | undefined) => Promise<unknown>;

/** 암호화 세션 위의 양방향 요청·응답. 폰과 PC 양쪽이 같은 클래스를 쓴다. */
export class Peer {
  private pending = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private seq = 0;
  private authenticated = false;
  closed = false;
  onRequest: Handler = async () => {
    throw new RpcError('unsupported');
  };
  onEvent: (ev: EventName, d: unknown) => void = () => {};
  onClose: () => void = () => {};
  /** 상대가 올바른 키로 암호화한 첫 프레임을 받았을 때 한 번 호출된다. */
  onAuthenticated: () => void = () => {};

  constructor(
    private transport: Transport,
    private session: Session,
  ) {
    transport.onText = (text) => this.receive(text);
    transport.onClose = () => this.shutdown();
  }

  call<M extends MethodName>(m: M, p: Params<M>, opts: { op?: string; timeoutMs?: number } = {}): Promise<Result<M>> {
    if (this.closed) return Promise.reject(new RpcError('disconnected'));
    const id = String(++this.seq);
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new RpcError('timeout'));
      }, opts.timeoutMs ?? 5000);
      this.pending.set(id, { resolve, reject, timer });
      this.sendMsg({ k: 'req', id, m, p, op: opts.op });
    }).then((r) => Methods[m].r.parse(r) as Result<M>);
  }

  emit(ev: EventName, d: unknown): void {
    if (!this.closed) this.sendMsg({ k: 'evt', ev, d });
  }

  close(): void {
    this.transport.close();
    this.shutdown();
  }

  private sendMsg(msg: RpcMessage): void {
    const sealed = this.session.seal(new TextEncoder().encode(JSON.stringify(msg)));
    this.transport.send(JSON.stringify({ t: 'x', d: toBase64(sealed) }));
  }

  private receive(text: string): void {
    let msg: RpcMessage;
    try {
      const frame = JSON.parse(text) as { t?: unknown; d?: unknown };
      if (frame.t !== 'x' || typeof frame.d !== 'string') throw new Error('frame');
      msg = RpcMessage.parse(JSON.parse(new TextDecoder().decode(this.session.open(fromBase64(frame.d)))));
    } catch {
      // 복호화·형식 실패 = 키가 다르거나 변조·재전송된 프레임. 연결을 끊는다.
      this.close();
      return;
    }
    if (!this.authenticated) {
      this.authenticated = true;
      this.onAuthenticated();
    }
    if (msg.k === 'res') {
      const waiter = this.pending.get(msg.id);
      if (!waiter) return;
      this.pending.delete(msg.id);
      clearTimeout(waiter.timer);
      if (msg.ok) waiter.resolve(msg.r);
      else waiter.reject(new RpcError(msg.e?.code ?? 'internal', msg.e?.msg));
    } else if (msg.k === 'evt') {
      this.onEvent(msg.ev, msg.d);
    } else {
      void this.handle(msg.id, msg.m, msg.p, msg.op);
    }
  }

  private async handle(id: string, m: MethodName, p: unknown, op: string | undefined): Promise<void> {
    try {
      const params = Methods[m].p.safeParse(p);
      if (!params.success) throw new RpcError('bad_request', m);
      const r = await this.onRequest(m, params.data, op);
      if (!this.closed) this.sendMsg({ k: 'res', id, ok: true, r });
    } catch (err) {
      const code = err instanceof RpcError ? err.code : 'internal';
      // 내부 오류 메시지는 상대에게 보내지 않는다(경로·키가 섞일 수 있음).
      if (!this.closed) this.sendMsg({ k: 'res', id, ok: false, e: { code, msg: code } });
    }
  }

  private shutdown(): void {
    if (this.closed) return;
    this.closed = true;
    for (const w of this.pending.values()) {
      clearTimeout(w.timer);
      w.reject(new RpcError('disconnected'));
    }
    this.pending.clear();
    this.onClose();
  }
}

function nextText(t: Transport, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new RpcError('timeout', 'handshake')), timeoutMs);
    t.onText = (text) => {
      clearTimeout(timer);
      resolve(text);
    };
    t.onClose = () => {
      clearTimeout(timer);
      reject(new RpcError('disconnected', 'handshake'));
    };
  });
}

/** 폰 쪽: 핸드셰이크를 마치고 Peer를 돌려준다. pairingNonce가 있으면 첫 페어링. */
export async function connectAsPhone(
  t: Transport,
  o: {
    identity: Identity;
    phoneId: string;
    phoneName: string;
    computerId: string;
    computerPub: string;
    pairingNonce?: Uint8Array;
    timeoutMs?: number;
  },
): Promise<Peer> {
  const hello = clientHello({
    identity: o.identity,
    phoneId: o.phoneId,
    phoneName: o.phoneName,
    deviceId: o.computerId,
    mode: o.pairingNonce ? 'pair' : 'resume',
  });
  const reply = nextText(t, o.timeoutMs ?? 4000);
  t.send(JSON.stringify(hello.msg));
  let welcome: WelcomeMsg;
  try {
    const parsed = JSON.parse(await reply) as Partial<WelcomeMsg> & { code?: string };
    if (parsed.t !== 'welcome' || typeof parsed.eph !== 'string' || typeof parsed.sig !== 'string' || typeof parsed.deviceId !== 'string') {
      throw new HandshakeError(parsed.code === 'unknown_phone' ? 'unknown_phone' : parsed.code === 'pairing_closed' ? 'pairing_closed' : 'malformed');
    }
    welcome = parsed as WelcomeMsg;
    const session = clientFinish({
      hello,
      identity: o.identity,
      welcome,
      deviceId: o.computerId,
      serverPub: o.computerPub,
      pairingNonce: o.pairingNonce,
    });
    return new Peer(t, session);
  } catch (err) {
    t.close();
    throw err;
  }
}

/**
 * PC 쪽(TypeScript 구현): 테스트와 데모에서 쓴다. 실제 데스크톱은 Rust(server.rs)가 같은 절차를 수행한다.
 * pair 모드의 폰은 첫 암호 프레임이 확인된 뒤에 onPaired로 알린다.
 */
export async function acceptPhone(
  t: Transport,
  o: {
    identity: Identity;
    deviceId: string;
    lookupPhone: (phoneId: string) => string | undefined;
    pairingNonce: () => Uint8Array | undefined;
    onPaired: (phone: { id: string; name: string; pubkey: string }) => void;
    timeoutMs?: number;
  },
): Promise<{ peer: Peer; phone: { id: string; name: string; pubkey: string } }> {
  try {
    const hello = JSON.parse(await nextText(t, o.timeoutMs ?? 4000)) as HelloMsg;
    if (hello.t !== 'hello' || hello.v !== 1 || typeof hello.phoneId !== 'string' || typeof hello.phoneName !== 'string') {
      throw new HandshakeError('malformed');
    }
    const accepted = serverAccept({
      identity: o.identity,
      deviceId: o.deviceId,
      hello,
      lookupPhone: o.lookupPhone,
      pairingNonce: hello.mode === 'pair' ? o.pairingNonce() : undefined,
    });
    const peer = new Peer(t, accepted.session);
    if (accepted.mode === 'pair') peer.onAuthenticated = () => o.onPaired(accepted.phone);
    t.send(JSON.stringify(accepted.welcome));
    return { peer, phone: accepted.phone };
  } catch (err) {
    if (err instanceof HandshakeError) t.send(JSON.stringify({ t: 'error', code: err.code }));
    t.close();
    throw err;
  }
}

/** 테스트·데모용 메모리 연결 한 쌍 */
export function memoryPair(): [Transport, Transport] {
  const make = (): Transport => ({ send: () => {}, close: () => {}, onText: () => {}, onClose: () => {} });
  const a = make();
  const b = make();
  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    queueMicrotask(() => {
      a.onClose();
      b.onClose();
    });
  };
  a.send = (text) => open && queueMicrotask(() => open && b.onText(text));
  b.send = (text) => open && queueMicrotask(() => open && a.onText(text));
  a.close = close;
  b.close = close;
  return [a, b];
}
