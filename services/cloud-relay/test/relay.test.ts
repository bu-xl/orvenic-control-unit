import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { issueToken, providerKeys } from '../src/auth';
import worker from '../src/index';

const BASE = 'https://relay.test';
let signKey: CryptoKey;
let otherKey: CryptoKey;

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  // Google·Apple의 서명 키 자리에 테스트용 키를 끼운다. 검증 로직 자체는 실제와 같다.
  const pair = await generateKeyPair('RS256', { extractable: true });
  signKey = pair.privateKey;
  otherKey = (await generateKeyPair('RS256', { extractable: true })).privateKey;
  const jwks = createLocalJWKSet({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256' }] });
  providerKeys.google = jwks;
  providerKeys.apple = jwks;
});

function idToken(sub: string, o: { aud?: string; iss?: string; exp?: string; nonce?: string; key?: CryptoKey } = {}) {
  return new SignJWT(o.nonce ? { nonce: o.nonce } : {})
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer(o.iss ?? 'https://accounts.google.com')
    .setAudience(o.aud ?? 'test-google-client')
    .setSubject(sub)
    .setIssuedAt()
    .setExpirationTime(o.exp ?? '5m')
    .sign(o.key ?? signKey);
}

function call(method: string, path: string, opts: { token?: string; body?: unknown; headers?: Record<string, string>; form?: Record<string, string> } = {}) {
  const headers = new Headers(opts.headers);
  if (opts.token) headers.set('authorization', `Bearer ${opts.token}`);
  let body: BodyInit | undefined;
  if (opts.form) body = new URLSearchParams(opts.form);
  else if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers.set('content-type', 'application/json');
  }
  return worker.fetch(new Request(BASE + path, { method, headers, body, redirect: 'manual' }), env);
}

async function login(sub: string): Promise<{ token: string; userId: string; tier: string }> {
  const res = await call('POST', '/v1/auth/google', { body: { idToken: await idToken(sub) } });
  expect(res.status).toBe(200);
  return res.json();
}

let eventSeq = 0;
function rcEvent(userId: string, type: string, o: { ids?: string[]; expiresInMs?: number; at?: number; id?: string; reason?: string } = {}) {
  return call('POST', '/v1/webhooks/revenuecat', {
    headers: { authorization: 'test-webhook-auth' },
    body: {
      event: {
        id: o.id ?? `evt-${++eventSeq}`,
        type,
        app_user_id: userId,
        entitlement_ids: o.ids ?? ['cloud'],
        expiration_at_ms: o.expiresInMs === undefined ? null : Date.now() + o.expiresInMs,
        event_timestamp_ms: o.at ?? Date.now(),
        cancel_reason: o.reason ?? null,
      },
    },
  });
}

async function subscribed(sub: string) {
  const session = await login(sub);
  expect((await rcEvent(session.userId, 'INITIAL_PURCHASE', { expiresInMs: 3_600_000 })).status).toBe(200);
  return session;
}

const device = (deviceId: string, platform = 'ios') => ({ deviceId, name: deviceId, platform, pubkey: 'ab'.repeat(32) });

async function deviceToken(session: { token: string }, deviceId: string, platform?: string): Promise<string> {
  const res = await call('POST', '/v1/devices', { token: session.token, body: device(deviceId, platform) });
  expect(res.status).toBe(200);
  return ((await res.json()) as { token: string }).token;
}

async function connect(token: string): Promise<WebSocket> {
  const res = await call('GET', '/v1/relay', { headers: { upgrade: 'websocket', 'sec-websocket-protocol': `ocu1, ${token}` } });
  expect(res.status).toBe(101);
  const ws = res.webSocket!;
  ws.accept();
  return ws;
}

const nextMessage = (ws: WebSocket) =>
  new Promise<unknown>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no message')), 1000);
    ws.addEventListener('message', (ev) => (clearTimeout(timer), resolve(JSON.parse(String(ev.data)))), { once: true });
  });
const closed = (ws: WebSocket) =>
  new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('not closed')), 1000);
    ws.addEventListener('close', (ev) => (clearTimeout(timer), resolve(ev.code)), { once: true });
  });

describe('로그인', () => {
  it('서명·발급자·대상·만료가 모두 맞는 토큰만 받아들이고, 같은 사용자는 같은 계정으로 돌아온다', async () => {
    const first = await login('google-user-1');
    const again = await login('google-user-1');
    expect(again.userId).toBe(first.userId);
    expect(first.tier).toBe('free');
    expect((await login('google-user-2')).userId).not.toBe(first.userId);

    const bad = [
      await idToken('x', { aud: 'someone-elses-app' }),
      await idToken('x', { iss: 'https://evil.example' }),
      await idToken('x', { exp: '-1m' }),
      await idToken('x', { key: otherKey }),
      'not.a.jwt-but-long-enough-to-pass-length',
    ];
    for (const token of bad) {
      expect((await call('POST', '/v1/auth/google', { body: { idToken: token } })).status).toBe(401);
    }
    const withNonce = await idToken('x', { nonce: 'n-1' });
    expect((await call('POST', '/v1/auth/google', { body: { idToken: withNonce, nonce: 'n-2' } })).status).toBe(401);
    expect((await call('POST', '/v1/auth/google', { body: { idToken: withNonce, nonce: 'n-1' } })).status).toBe(200);
  });

  it('Apple 토큰은 Apple 발급자·번들 id로만 통과하고 Google 계정과 섞이지 않는다', async () => {
    const apple = await idToken('same-sub', { iss: 'https://appleid.apple.com', aud: 'com.orvenic.controlunit' });
    const res = await call('POST', '/v1/auth/apple', { body: { idToken: apple } });
    expect(res.status).toBe(200);
    const google = await login('same-sub');
    expect(((await res.json()) as { userId: string }).userId).not.toBe(google.userId);
    expect((await call('POST', '/v1/auth/apple', { body: { idToken: await idToken('same-sub') } })).status).toBe(401);
  });

  it('브라우저 로그인: state와 교환 코드는 한 번만 쓸 수 있고 앱 스킴으로만 돌아간다', async () => {
    const start = await call('GET', '/v1/auth/google/start?redirect=https://evil.example');
    expect(start.status).toBe(302);
    const authUrl = new URL(start.headers.get('location')!);
    expect(authUrl.origin).toBe('https://accounts.google.com');
    expect(authUrl.searchParams.get('redirect_uri')).toBe('https://relay.example.com/v1/auth/google/callback');
    const state = authUrl.searchParams.get('state')!;
    const nonce = authUrl.searchParams.get('nonce')!;

    // 다른 로그인 시도에서 얻은 토큰(nonce 불일치)은 거부되고, 그 state는 소모된다
    const wrong = await call('POST', '/v1/auth/google/callback', { form: { state, id_token: await idToken('web-user', { nonce: 'other' }) } });
    expect(wrong.headers.get('location')).toBe('orvenic://auth?error=invalid_token');
    const reused = await call('POST', '/v1/auth/google/callback', { form: { state, id_token: await idToken('web-user', { nonce }) } });
    expect(reused.headers.get('location')).toBe('orvenic://auth?error=expired');

    const start2 = new URL((await call('GET', '/v1/auth/google/start')).headers.get('location')!);
    const ok = await call('POST', '/v1/auth/google/callback', {
      form: { state: start2.searchParams.get('state')!, id_token: await idToken('web-user', { nonce: start2.searchParams.get('nonce')! }) },
    });
    const back = new URL(ok.headers.get('location')!);
    expect(back.protocol).toBe('orvenic:');
    const code = back.searchParams.get('code')!;

    const session = await call('POST', '/v1/auth/exchange', { body: { code } });
    expect(session.status).toBe(200);
    const { token } = (await session.json()) as { token: string };
    expect((await call('GET', '/v1/me', { token })).status).toBe(200);
    expect((await call('POST', '/v1/auth/exchange', { body: { code } })).status).toBe(401);
  });

  it('토큰이 없거나 기기 토큰이면 계정 API를 쓸 수 없다', async () => {
    const session = await login('guard-user');
    expect((await call('GET', '/v1/me')).status).toBe(401);
    expect((await call('GET', '/v1/me', { token: 'garbage' })).status).toBe(401);
    const dev = await deviceToken(session, 'phone-g');
    expect((await call('GET', '/v1/me', { token: dev })).status).toBe(401);
    expect((await call('GET', '/v1/nope', { token: session.token })).status).toBe(404);
  });
});

describe('구독 웹훅', () => {
  it('공유 비밀이 틀리면 거부한다', async () => {
    const res = await call('POST', '/v1/webhooks/revenuecat', { headers: { authorization: 'wrong' }, body: {} });
    expect(res.status).toBe(401);
    expect((await call('POST', '/v1/webhooks/revenuecat', { body: {} })).status).toBe(401);
  });

  it('구매 → cloud, 같은 이벤트 재전송은 한 번만 반영, 늦게 온 옛 이벤트는 무시', async () => {
    const session = await login('sub-user');
    const tier = async () => ((await (await call('GET', '/v1/me', { token: session.token })).json()) as { tier: string }).tier;
    const t0 = Date.now();

    await rcEvent(session.userId, 'INITIAL_PURCHASE', { expiresInMs: 60_000, at: t0, id: 'evt-a' });
    expect(await tier()).toBe('cloud');
    const dup = await rcEvent(session.userId, 'EXPIRATION', { at: t0 + 1, id: 'evt-a' });
    expect(await dup.json()).toMatchObject({ duplicate: true });
    expect(await tier()).toBe('cloud');

    await rcEvent(session.userId, 'EXPIRATION', { at: t0 - 5000 }); // 구매보다 먼저 발생한 옛 만료가 뒤늦게 도착
    expect(await tier()).toBe('cloud');
    await rcEvent(session.userId, 'CANCELLATION', { at: t0 + 10 }); // 자동 갱신만 끔 → 만료 전까지 유지
    expect(await tier()).toBe('cloud');
    await rcEvent(session.userId, 'EXPIRATION', { at: t0 + 20 });
    expect(await tier()).toBe('free');
  });

  it('평생권은 구독 만료와 무관하게 남고, 환불되면 회수된다', async () => {
    const session = await login('pro-user');
    const tier = async () => ((await (await call('GET', '/v1/me', { token: session.token })).json()) as { tier: string }).tier;
    const t0 = Date.now();
    await rcEvent(session.userId, 'NON_RENEWING_PURCHASE', { ids: ['pro'], at: t0 });
    await rcEvent(session.userId, 'INITIAL_PURCHASE', { ids: ['cloud'], expiresInMs: 60_000, at: t0 + 1 });
    expect(await tier()).toBe('cloud');
    await rcEvent(session.userId, 'EXPIRATION', { ids: ['cloud'], at: t0 + 2 });
    expect(await tier()).toBe('pro');
    await rcEvent(session.userId, 'CANCELLATION', { ids: ['pro'], at: t0 + 3, reason: 'CUSTOMER_SUPPORT' });
    expect(await tier()).toBe('free');
    expect(await (await rcEvent('anonymous-rc-id', 'INITIAL_PURCHASE')).json()).toMatchObject({ ignored: 'unknown_user' });
  });
});

describe('암호화 백업', () => {
  it('구독자만 쓸 수 있다', async () => {
    const free = await login('backup-free');
    expect((await call('GET', '/v1/backup', { token: free.token })).status).toBe(403);
    expect((await call('PUT', '/v1/backup', { token: free.token, body: { baseVersion: 0, blob: 'x', deviceId: 'p' } })).status).toBe(403);
  });

  it('버전이 어긋난 쓰기는 409로 거부해 조용히 덮어쓰지 않는다', async () => {
    const s = await subscribed('backup-user');
    expect((await call('GET', '/v1/backup', { token: s.token })).status).toBe(404);

    const put = (baseVersion: number, blob: string, deviceId: string) => call('PUT', '/v1/backup', { token: s.token, body: { baseVersion, blob, deviceId } });
    expect(await (await put(0, 'cipher-A1', 'phone-a')).json()).toMatchObject({ version: 1 });
    expect(await (await put(1, 'cipher-A2', 'phone-a')).json()).toMatchObject({ version: 2 });

    const stale = await put(1, 'cipher-B', 'phone-b'); // 다른 폰이 옛 버전을 기준으로 올림
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ error: 'conflict', version: 2, deviceId: 'phone-a' });
    expect((await put(0, 'cipher-B', 'phone-b')).status).toBe(409); // 이미 있는데 처음인 척

    expect(await (await call('GET', '/v1/backup', { token: s.token })).json()).toMatchObject({ version: 2, blob: 'cipher-A2', deviceId: 'phone-a' });
    expect((await put(2, 'x'.repeat(512 * 1024 + 1), 'phone-a')).status).toBe(400);
  });
});

describe('릴레이', () => {
  it('같은 계정의 기기끼리 봉투를 그대로 전달하고, 상대가 없으면 offline을 알린다', async () => {
    const s = await subscribed('relay-user');
    const phone = await connect(await deviceToken(s, 'phone-1'));
    const pc = await connect(await deviceToken(s, 'pc-1', 'windows'));

    const toPc = nextMessage(pc);
    phone.send(JSON.stringify({ to: 'pc-1', d: '{"t":"x","d":"b64-ciphertext"}' }));
    expect(await toPc).toEqual({ from: 'phone-1', d: '{"t":"x","d":"b64-ciphertext"}' });

    const toPhone = nextMessage(phone);
    pc.send(JSON.stringify({ to: 'phone-1', d: 'reply' }));
    expect(await toPhone).toEqual({ from: 'pc-1', d: 'reply' });

    const offline = nextMessage(phone);
    phone.send(JSON.stringify({ to: 'mac-9', d: 'hello' }));
    expect(await offline).toEqual({ t: 'offline', to: 'mac-9' });
  });

  it('다른 계정의 기기에는 같은 id를 써도 닿지 않는다', async () => {
    const a = await subscribed('relay-a');
    const b = await subscribed('relay-b');
    const aPhone = await connect(await deviceToken(a, 'phone-1'));
    const bPc = await connect(await deviceToken(b, 'pc-1', 'macos'));
    let leaked = false;
    bPc.addEventListener('message', () => (leaked = true));
    const offline = nextMessage(aPhone);
    aPhone.send(JSON.stringify({ to: 'pc-1', d: 'secret' }));
    expect(await offline).toEqual({ t: 'offline', to: 'pc-1' });
    expect(leaked).toBe(false);
  });

  it('구독자가 아니거나, 사용자 토큰이거나, 등록되지 않은 기기면 접속할 수 없다', async () => {
    const free = await login('relay-free');
    const upgrade = (token: string) => call('GET', '/v1/relay', { headers: { upgrade: 'websocket', 'sec-websocket-protocol': `ocu1, ${token}` } });
    expect((await upgrade(await deviceToken(free, 'phone-f'))).status).toBe(403);
    const s = await subscribed('relay-guard');
    expect((await upgrade(s.token)).status).toBe(401);
    const forged = await issueToken(env, { sub: s.userId, typ: 'device', did: 'never-registered' }, 60_000);
    expect((await upgrade(forged)).status).toBe(401);
    expect((await call('GET', '/v1/relay', { token: s.token })).status).toBe(426);
  });

  it('기기를 해제하면 연결이 끊기고 그 토큰으로 다시 들어올 수 없다', async () => {
    const s = await subscribed('relay-revoke');
    const lostToken = await deviceToken(s, 'lost-phone');
    const lost = await connect(lostToken);
    const pc = await connect(await deviceToken(s, 'pc-1', 'windows'));
    const closing = closed(lost);
    expect((await call('DELETE', '/v1/devices/lost-phone', { token: s.token })).status).toBe(200);
    expect(await closing).toBe(4001);

    const again = await call('GET', '/v1/relay', { headers: { upgrade: 'websocket', 'sec-websocket-protocol': `ocu1, ${lostToken}` } });
    expect(again.status).toBe(401);
    const list = (await (await call('GET', '/v1/devices', { token: s.token })).json()) as { devices: { id: string }[] };
    expect(list.devices.map((d) => d.id)).toEqual(['pc-1']);
    const offline = nextMessage(pc);
    pc.send(JSON.stringify({ to: 'lost-phone', d: 'x' }));
    expect(await offline).toEqual({ t: 'offline', to: 'lost-phone' });
  });

  it('구독이 만료되면 열려 있던 연결도 닫힌다', async () => {
    const s = await subscribed('relay-expire');
    const phone = await connect(await deviceToken(s, 'phone-1'));
    const closing = closed(phone);
    await rcEvent(s.userId, 'EXPIRATION', { at: Date.now() + 1000 });
    expect(await closing).toBe(4001);
  });
});

describe('계정 삭제', () => {
  it('백업·기기·구독 기록이 함께 지워지고 남은 토큰은 쓸 수 없다', async () => {
    const s = await subscribed('delete-me');
    await deviceToken(s, 'phone-1');
    await call('PUT', '/v1/backup', { token: s.token, body: { baseVersion: 0, blob: 'cipher', deviceId: 'phone-1' } });
    expect((await call('DELETE', '/v1/account', { token: s.token })).status).toBe(200);

    for (const table of ['users', 'devices', 'entitlements', 'backups']) {
      const column = table === 'users' ? 'id' : 'user_id';
      const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?`).bind(s.userId).first<{ n: number }>();
      expect(row!.n, table).toBe(0);
    }
    expect((await call('GET', '/v1/me', { token: s.token })).status).toBe(401);
  });
});
