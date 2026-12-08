/**
 * ORVENIC Control Unit cloud-relay — Cloud Sync+ 구독자용 선택 서버.
 * 로그인(Apple·Google 토큰 검증), 구독 상태, 암호화 백업 보관, 집 밖 릴레이를 맡는다.
 * 백업과 릴레이 내용은 기기에서 암호화돼 오므로 이 서버는 암호문만 다룬다.
 */
import { z } from 'zod';
import { issueToken, providerAudiences, verifyProviderToken, verifyToken, type Claims, type Provider } from './auth';

export { RelayRoom } from './room';

export interface Env {
  DB: D1Database;
  RELAY: DurableObjectNamespace;
  SESSION_SECRET: string;
  REVENUECAT_WEBHOOK_AUTH: string;
  PUBLIC_URL: string;
  APP_REDIRECT: string;
  APPLE_BUNDLE_ID: string;
  APPLE_SERVICES_ID: string;
  GOOGLE_CLIENT_ID: string;
}

const DAY = 24 * 60 * 60 * 1000;
const USER_TOKEN_MS = 30 * DAY;
const DEVICE_TOKEN_MS = 365 * DAY;
const STATE_MS = 10 * 60 * 1000;
const CODE_MS = 2 * 60 * 1000;
const MAX_BLOB = 512 * 1024;

class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
  }
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const randomId = (bytes = 24) => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes)))).replace(/[+/=]/g, (c) => ({ '+': '-', '/': '_', '=': '' })[c]!);

async function body<T>(req: Request, schema: z.ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new HttpError(400, 'bad_request');
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new HttpError(400, 'bad_request');
  return parsed.data;
}

function constantTimeEqual(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < x.length; i++) diff |= x[i]! ^ (y[i % (y.length || 1)] ?? 0);
  return diff === 0;
}

// ── 인증 ────────────────────────────────────────────────────────────────

async function authenticate(req: Request, env: Env, kind: Claims['typ']): Promise<Claims> {
  const header = req.headers.get('authorization') ?? '';
  const claims = header.startsWith('Bearer ') ? await verifyToken(env, header.slice(7)) : null;
  if (!claims || claims.typ !== kind) throw new HttpError(401, 'unauthorized');
  return claims;
}

async function upsertUser(env: Env, provider: Provider, sub: string): Promise<string> {
  const existing = await env.DB.prepare('SELECT id FROM users WHERE provider = ? AND sub = ?').bind(provider, sub).first<{ id: string }>();
  if (existing) return existing.id;
  const id = crypto.randomUUID();
  // 동시에 두 번 가입 요청이 와도 UNIQUE(provider, sub)로 한 계정만 남는다.
  await env.DB.prepare('INSERT OR IGNORE INTO users (id, provider, sub, created_at) VALUES (?, ?, ?, ?)').bind(id, provider, sub, Date.now()).run();
  const row = await env.DB.prepare('SELECT id FROM users WHERE provider = ? AND sub = ?').bind(provider, sub).first<{ id: string }>();
  return row!.id;
}

async function tierOf(env: Env, userId: string): Promise<{ tier: 'free' | 'pro' | 'cloud'; cloudExpiresAt: number }> {
  const row = await env.DB.prepare('SELECT pro, cloud_expires_at FROM entitlements WHERE user_id = ?').bind(userId).first<{ pro: number; cloud_expires_at: number }>();
  const cloudExpiresAt = row?.cloud_expires_at ?? 0;
  return { tier: cloudExpiresAt > Date.now() ? 'cloud' : row?.pro ? 'pro' : 'free', cloudExpiresAt };
}

async function requireCloud(env: Env, userId: string): Promise<void> {
  if ((await tierOf(env, userId)).tier !== 'cloud') throw new HttpError(403, 'subscription_required');
}

const sessionResponse = async (env: Env, userId: string) =>
  json({ token: await issueToken(env, { sub: userId, typ: 'user' }, USER_TOKEN_MS), userId, ...(await tierOf(env, userId)) });

const NativeLogin = z.object({ idToken: z.string().min(20).max(4096), nonce: z.string().max(200).optional() });

async function nativeLogin(req: Request, env: Env, provider: Provider): Promise<Response> {
  const { idToken, nonce } = await body(req, NativeLogin);
  const sub = await verifyProviderToken(env, provider, idToken, nonce);
  if (!sub) throw new HttpError(401, 'invalid_token');
  return sessionResponse(env, await upsertUser(env, provider, sub));
}

/** 인앱 브라우저 로그인 시작. 돌아올 주소는 앱 스킴으로 고정이라 임의 주소로 보낼 수 없다. */
async function startWebLogin(env: Env, provider: Provider): Promise<Response> {
  const state = randomId();
  const nonce = randomId();
  await env.DB.prepare('INSERT INTO login_states (id, kind, provider, value, expires_at) VALUES (?, ?, ?, ?, ?)')
    .bind(state, 'state', provider, nonce, Date.now() + STATE_MS)
    .run();
  const url = new URL(provider === 'apple' ? 'https://appleid.apple.com/auth/authorize' : 'https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: provider === 'apple' ? env.APPLE_SERVICES_ID : env.GOOGLE_CLIENT_ID,
    redirect_uri: `${env.PUBLIC_URL}/v1/auth/${provider}/callback`,
    response_type: provider === 'apple' ? 'code id_token' : 'id_token',
    response_mode: 'form_post',
    scope: provider === 'apple' ? '' : 'openid',
    state,
    nonce,
  }).toString();
  return Response.redirect(url.toString(), 302);
}

/** 제공자가 id_token을 form POST로 돌려준다. 검증 뒤 1회용 코드를 앱 스킴으로 넘긴다. */
async function finishWebLogin(req: Request, env: Env, provider: Provider): Promise<Response> {
  const fail = (code: string) => Response.redirect(`${env.APP_REDIRECT}?error=${code}`, 302);
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail('bad_request');
  }
  const state = form.get('state');
  const idToken = form.get('id_token');
  if (typeof state !== 'string' || typeof idToken !== 'string') return fail('bad_request');
  // 한 번 쓴 state는 지운다(재사용 방지).
  const row = await env.DB.prepare("DELETE FROM login_states WHERE id = ? AND kind = 'state' AND provider = ? RETURNING value, expires_at")
    .bind(state, provider)
    .first<{ value: string; expires_at: number }>();
  if (!row || row.expires_at < Date.now()) return fail('expired');
  const sub = await verifyProviderToken(env, provider, idToken, row.value);
  if (!sub) return fail('invalid_token');
  const code = randomId();
  await env.DB.prepare('INSERT INTO login_states (id, kind, provider, value, expires_at) VALUES (?, ?, ?, ?, ?)')
    .bind(code, 'code', provider, await upsertUser(env, provider, sub), Date.now() + CODE_MS)
    .run();
  return Response.redirect(`${env.APP_REDIRECT}?code=${code}`, 302);
}

async function exchangeCode(req: Request, env: Env): Promise<Response> {
  const { code } = await body(req, z.object({ code: z.string().min(10).max(100) }));
  const row = await env.DB.prepare("DELETE FROM login_states WHERE id = ? AND kind = 'code' RETURNING value, expires_at")
    .bind(code)
    .first<{ value: string; expires_at: number }>();
  if (!row || row.expires_at < Date.now()) throw new HttpError(401, 'invalid_code');
  return sessionResponse(env, row.value);
}

// ── 기기 ────────────────────────────────────────────────────────────────

const DeviceInput = z.object({
  deviceId: z.string().min(1).max(80),
  name: z.string().min(1).max(60),
  platform: z.enum(['ios', 'android', 'windows', 'macos']),
  pubkey: z.string().regex(/^[0-9a-f]{64}$/),
});

/** 로그인한 폰이 자기 자신과 페어링된 PC를 등록하고 기기용 릴레이 토큰을 받는다. */
async function registerDevice(req: Request, env: Env, userId: string): Promise<Response> {
  const d = await body(req, DeviceInput);
  await env.DB.prepare(
    `INSERT INTO devices (user_id, id, name, platform, pubkey, created_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?, NULL)
     ON CONFLICT (user_id, id) DO UPDATE SET name = excluded.name, platform = excluded.platform, pubkey = excluded.pubkey, revoked_at = NULL`,
  )
    .bind(userId, d.deviceId, d.name, d.platform, d.pubkey, Date.now())
    .run();
  return json({ token: await issueToken(env, { sub: userId, typ: 'device', did: d.deviceId }, DEVICE_TOKEN_MS) });
}

async function kick(env: Env, userId: string, deviceId: string | null): Promise<void> {
  const room = env.RELAY.get(env.RELAY.idFromName(userId));
  await room.fetch(`https://room/kick${deviceId ? `?device=${encodeURIComponent(deviceId)}` : ''}`, { method: 'POST' });
}

// ── 백업 ────────────────────────────────────────────────────────────────

const BackupInput = z.object({
  /** 이 기기가 마지막으로 받은 버전. 처음 올릴 때는 0. */
  baseVersion: z.number().int().min(0),
  blob: z.string().min(1).max(MAX_BLOB),
  deviceId: z.string().min(1).max(80),
});

async function putBackup(req: Request, env: Env, userId: string): Promise<Response> {
  const input = await body(req, BackupInput);
  const now = Date.now();
  // 버전이 맞을 때만 쓰는 한 문장. 두 기기가 동시에 올리면 하나만 성공한다.
  const result =
    input.baseVersion === 0
      ? await env.DB.prepare('INSERT OR IGNORE INTO backups (user_id, version, blob, device_id, updated_at) VALUES (?, 1, ?, ?, ?)')
          .bind(userId, input.blob, input.deviceId, now)
          .run()
      : await env.DB.prepare('UPDATE backups SET version = version + 1, blob = ?, device_id = ?, updated_at = ? WHERE user_id = ? AND version = ?')
          .bind(input.blob, input.deviceId, now, userId, input.baseVersion)
          .run();
  const current = await env.DB.prepare('SELECT version, device_id, updated_at FROM backups WHERE user_id = ?')
    .bind(userId)
    .first<{ version: number; device_id: string; updated_at: number }>();
  if (result.meta.changes === 0) {
    // 다른 기기가 먼저 올렸다. 조용히 덮어쓰지 않고 어느 쪽을 남길지 앱이 묻게 한다.
    return json({ error: 'conflict', version: current?.version ?? 0, deviceId: current?.device_id ?? null }, 409);
  }
  return json({ version: current!.version, updatedAt: current!.updated_at });
}

// ── RevenueCat 웹훅 ──────────────────────────────────────────────────────

const RcEvent = z.object({
  event: z.object({
    id: z.string().min(1),
    type: z.string(),
    app_user_id: z.string(),
    entitlement_ids: z.array(z.string()).nullish(),
    expiration_at_ms: z.number().nullish(),
    event_timestamp_ms: z.number(),
    cancel_reason: z.string().nullish(),
  }),
});

const GRANTS = ['INITIAL_PURCHASE', 'RENEWAL', 'UNCANCELLATION', 'NON_RENEWING_PURCHASE', 'PRODUCT_CHANGE', 'SUBSCRIPTION_EXTENDED'];

async function revenuecatWebhook(req: Request, env: Env): Promise<Response> {
  if (!env.REVENUECAT_WEBHOOK_AUTH || !constantTimeEqual(req.headers.get('authorization') ?? '', env.REVENUECAT_WEBHOOK_AUTH)) {
    throw new HttpError(401, 'unauthorized');
  }
  const { event } = await body(req, RcEvent);
  const seen = await env.DB.prepare('INSERT OR IGNORE INTO webhook_events (id, received_at) VALUES (?, ?)').bind(event.id, Date.now()).run();
  if (seen.meta.changes === 0) return json({ ok: true, duplicate: true });

  // 앱은 로그인 직후 결제 SDK에 우리 계정 id를 알려 준다. 계정 없는 구매(익명 id)는 서버가 알 필요가 없다.
  const user = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(event.app_user_id).first<{ id: string }>();
  if (!user) return json({ ok: true, ignored: 'unknown_user' });

  const ids = event.entitlement_ids ?? [];
  const refunded = event.type === 'CANCELLATION' && event.cancel_reason === 'CUSTOMER_SUPPORT';
  let pro: number | null = null;
  let cloud: number | null = null;
  if (GRANTS.includes(event.type)) {
    if (ids.includes('pro')) pro = 1;
    if (ids.includes('cloud')) cloud = event.expiration_at_ms ?? 0;
  } else if (event.type === 'EXPIRATION' || refunded) {
    if (ids.includes('pro')) pro = 0;
    if (ids.includes('cloud')) cloud = 0;
  } else {
    // CANCELLATION(자동 갱신만 끔)·BILLING_ISSUE 등: 만료 시각까지는 그대로 쓴다.
    return json({ ok: true, ignored: event.type });
  }
  // 늦게 도착한 옛 이벤트가 최신 상태를 되돌리지 않도록 발생 시각을 비교한다.
  await env.DB.prepare(
    `INSERT INTO entitlements (user_id, pro, cloud_expires_at, updated_at) VALUES (?1, COALESCE(?2, 0), COALESCE(?3, 0), ?4)
     ON CONFLICT (user_id) DO UPDATE SET
       pro = COALESCE(?2, pro), cloud_expires_at = COALESCE(?3, cloud_expires_at), updated_at = ?4
     WHERE ?4 >= updated_at`,
  )
    .bind(user.id, pro, cloud, event.event_timestamp_ms)
    .run();
  if (cloud === 0) await kick(env, user.id, null);
  return json({ ok: true });
}

// ── 릴레이 ───────────────────────────────────────────────────────────────

/** WebSocket은 헤더를 붙일 수 없는 환경이 있어 토큰을 서브프로토콜로 받는다: `ocu1, <기기 토큰>` */
async function openRelay(req: Request, env: Env): Promise<Response> {
  if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') throw new HttpError(426, 'upgrade_required');
  const [proto, token] = (req.headers.get('sec-websocket-protocol') ?? '').split(',').map((s) => s.trim());
  const claims = proto === 'ocu1' && token ? await verifyToken(env, token) : null;
  if (!claims || claims.typ !== 'device' || !claims.did) throw new HttpError(401, 'unauthorized');
  const device = await env.DB.prepare('SELECT revoked_at FROM devices WHERE user_id = ? AND id = ?')
    .bind(claims.sub, claims.did)
    .first<{ revoked_at: number | null }>();
  if (!device || device.revoked_at !== null) throw new HttpError(401, 'device_revoked');
  await requireCloud(env, claims.sub);
  const headers = new Headers(req.headers);
  headers.set('x-device-id', claims.did);
  return env.RELAY.get(env.RELAY.idFromName(claims.sub)).fetch(new Request('https://room/connect', { headers }));
}

// ── 라우터 ───────────────────────────────────────────────────────────────

async function route(req: Request, env: Env): Promise<Response> {
  const { pathname } = new URL(req.url);
  const is = (method: string, path: string) => req.method === method && pathname === path;
  const provider = pathname.match(/^\/v1\/auth\/(apple|google)(\/start|\/callback)?$/);

  if (is('GET', '/v1/health')) return json({ ok: true });
  if (provider) {
    const p = provider[1] as Provider;
    if (!providerAudiences(env, p).length) throw new HttpError(503, 'provider_not_configured');
    if (req.method === 'POST' && !provider[2]) return nativeLogin(req, env, p);
    if (req.method === 'GET' && provider[2] === '/start') return startWebLogin(env, p);
    if (req.method === 'POST' && provider[2] === '/callback') return finishWebLogin(req, env, p);
  }
  if (is('POST', '/v1/auth/exchange')) return exchangeCode(req, env);
  if (is('POST', '/v1/webhooks/revenuecat')) return revenuecatWebhook(req, env);
  if (is('GET', '/v1/relay')) return openRelay(req, env);

  if (pathname.startsWith('/v1/')) {
    const { sub: userId } = await authenticate(req, env, 'user');
    // 삭제된 계정의 남은 토큰을 막는다.
    if (!(await env.DB.prepare('SELECT 1 FROM users WHERE id = ?').bind(userId).first())) throw new HttpError(401, 'unauthorized');

    if (is('GET', '/v1/me')) return json({ userId, ...(await tierOf(env, userId)) });
    if (is('DELETE', '/v1/account')) {
      await kick(env, userId, null);
      // devices·entitlements·backups는 ON DELETE CASCADE로 함께 지워진다.
      await env.DB.batch([
        env.DB.prepare('DELETE FROM login_states WHERE kind = ? AND value = ?').bind('code', userId),
        env.DB.prepare('DELETE FROM users WHERE id = ?').bind(userId),
      ]);
      return json({ ok: true });
    }
    if (is('POST', '/v1/devices')) return registerDevice(req, env, userId);
    if (is('GET', '/v1/devices')) {
      const rows = await env.DB.prepare('SELECT id, name, platform, pubkey, created_at AS createdAt FROM devices WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at')
        .bind(userId)
        .all();
      return json({ devices: rows.results });
    }
    const device = pathname.match(/^\/v1\/devices\/([^/]{1,80})$/);
    if (device && req.method === 'DELETE') {
      const id = decodeURIComponent(device[1]!);
      await env.DB.prepare('UPDATE devices SET revoked_at = ? WHERE user_id = ? AND id = ? AND revoked_at IS NULL').bind(Date.now(), userId, id).run();
      await kick(env, userId, id);
      return json({ ok: true });
    }
    if (is('GET', '/v1/backup')) {
      await requireCloud(env, userId);
      const row = await env.DB.prepare('SELECT version, blob, device_id AS deviceId, updated_at AS updatedAt FROM backups WHERE user_id = ?').bind(userId).first();
      return row ? json(row) : json({ error: 'not_found' }, 404);
    }
    if (is('PUT', '/v1/backup')) {
      await requireCloud(env, userId);
      return putBackup(req, env, userId);
    }
  }
  throw new HttpError(404, 'not_found');
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    try {
      return await route(req, env);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.code }, err.status);
      // 내부 오류 내용은 응답에 싣지 않는다. 토큰·키가 섞일 수 있어 로그에도 종류만 남긴다.
      console.error('unhandled', err instanceof Error ? err.name : 'unknown');
      return json({ error: 'internal' }, 500);
    }
  },
  /** 만료된 로그인 상태와 오래된 웹훅 기록을 치운다 (wrangler.jsonc triggers.crons). */
  async scheduled(_: ScheduledController, env: Env): Promise<void> {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM login_states WHERE expires_at < ?').bind(Date.now()),
      env.DB.prepare('DELETE FROM webhook_events WHERE received_at < ?').bind(Date.now() - 90 * DAY),
    ]);
  },
} satisfies ExportedHandler<Env>;
