import { z } from 'zod';
import { fromBase64, toBase64 } from './crypto';
import {
  ComputerState,
  EntitlementProof,
  FavoritesBundle,
  LightPatch,
  LightState,
  QrPayload,
} from './schema';

export const ErrorCode = z.enum([
  'disconnected',
  'unsupported',
  'output_unavailable',
  'phone_required',
  'not_allowed',
  'timeout',
  'bad_request',
  'internal',
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

export class RpcError extends Error {
  constructor(
    public code: ErrorCode,
    message?: string,
  ) {
    super(message ?? code);
  }
}

const empty = z.object({});

/**
 * 암호화 세션 안에서 주고받는 요청 목록. 여기에 없는 요청은 존재하지 않는다.
 * 데스크톱이 실행하는 것은 등록된 앱 id뿐이며 임의 명령을 받는 메서드는 없다.
 */
export const Methods = {
  // 폰 → 데스크톱
  'state.get': { p: empty, r: ComputerState },
  'audio.setOutput': { p: z.object({ outputId: z.string().min(1) }), r: empty },
  'audio.setVolume': { p: z.object({ volume: z.number().min(0).max(100) }), r: empty },
  'audio.setMute': { p: z.object({ muted: z.boolean() }), r: empty },
  'mic.setMute': { p: z.object({ muted: z.boolean() }), r: empty },
  'app.launch': { p: z.object({ appId: z.string().min(1) }), r: z.object({ verified: z.boolean() }) },
  'favorites.put': { p: FavoritesBundle, r: empty },
  'entitlement.put': { p: EntitlementProof, r: empty },
  'cloud.grant': { p: z.object({ relayUrl: z.url(), token: z.string().min(1) }), r: empty },
  /** 집 밖에서 Bridge 조명을 제어할 때 PC가 대신 요청한다. 경로는 조명·그룹·장면 리소스로 제한. */
  'hue.proxy': {
    p: z.object({
      bridgeId: z.string().min(1),
      method: z.enum(['GET', 'PUT']),
      path: z.string().regex(/^\/clip\/v2\/resource\/(light|grouped_light|scene|room|zone|device|zigbee_connectivity)(\/[0-9a-f-]+)?$/),
      body: z.unknown().optional(),
    }),
    r: z.object({ status: z.number(), body: z.unknown() }),
  },
  unpair: { p: empty, r: empty },
  // 데스크톱 → 폰 (BLE 중계)
  'light.set': { p: z.object({ remoteId: z.string().min(1), patch: LightPatch }), r: z.object({ verified: z.boolean() }) },
  'light.get': { p: z.object({ remoteId: z.string().min(1) }), r: LightState },
} as const;

export type MethodName = keyof typeof Methods;
export type Params<M extends MethodName> = z.infer<(typeof Methods)[M]['p']>;
export type Result<M extends MethodName> = z.infer<(typeof Methods)[M]['r']>;

export const MethodNames = Object.keys(Methods) as MethodName[];

export const EventName = z.enum(['state', 'favorites', 'entitlement']);
export type EventName = z.infer<typeof EventName>;

export const RpcMessage = z.discriminatedUnion('k', [
  z.object({
    k: z.literal('req'),
    id: z.string().min(1).max(40),
    m: z.enum(MethodNames as [MethodName, ...MethodName[]]),
    p: z.unknown(),
    /** 멱등 키 `run_id:항목:시도`. 같은 키가 다시 오면 처음 결과를 돌려준다. */
    op: z.string().max(200).optional(),
  }),
  z.object({
    k: z.literal('res'),
    id: z.string(),
    ok: z.boolean(),
    r: z.unknown().optional(),
    e: z.object({ code: ErrorCode, msg: z.string() }).optional(),
  }),
  z.object({ k: z.literal('evt'), ev: EventName, d: z.unknown() }),
]);
export type RpcMessage = z.infer<typeof RpcMessage>;

// ── QR ──────────────────────────────────────────────────────────────────

const QR_PREFIX = 'orvenic://pair?d=';

export class QrError extends Error {
  constructor(public code: 'invalid' | 'expired') {
    super(`qr: ${code}`);
  }
}

export function encodeQr(payload: QrPayload): string {
  const b64 = toBase64(new TextEncoder().encode(JSON.stringify(QrPayload.parse(payload))));
  return QR_PREFIX + b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeQr(text: string, now: number): QrPayload {
  if (!text.startsWith(QR_PREFIX)) throw new QrError('invalid');
  let payload: QrPayload;
  try {
    const b64 = text.slice(QR_PREFIX.length).replace(/-/g, '+').replace(/_/g, '/');
    payload = QrPayload.parse(JSON.parse(new TextDecoder().decode(fromBase64(b64))));
  } catch {
    throw new QrError('invalid');
  }
  if (now >= payload.exp) throw new QrError('expired');
  return payload;
}
