import type { Computer, Platform, Tier } from '@orvenic/protocol';

// ── 요금제 ──────────────────────────────────────────────────────────────

/** 무료 한도. 제어 기능은 잠그지 않고 개수만 제한한다. (docs/PRODUCT_PLAN.md 2.1) */
export const FREE_LIMITS = { presets: 2, pages: 1, computersPerPlatform: 1 } as const;
export const REWARDED_SLOT_MS = 24 * 60 * 60 * 1000;
/** 구독 만료 뒤 재확인을 못 해도 유료 기능을 유지하는 기간(오프라인·결제 재시도 대비) */
export const SUBSCRIPTION_GRACE_MS = 3 * 24 * 60 * 60 * 1000;

export interface EntitlementState {
  /** Pro 평생 구매 보유 */
  lifetime: boolean;
  /** Cloud Sync+ 구독. expiresAt은 스토어가 알려 준 만료 시각. */
  subscription: { expiresAt: number } | null;
  /** 보상형 광고로 얻은 추가 프리셋 슬롯의 만료 시각 */
  rewardedSlotUntil: number | null;
  /** 스토어에서 마지막으로 확인한 시각 */
  verifiedAt: number;
  source: 'none' | 'store' | 'demo';
}

export const NO_ENTITLEMENT: EntitlementState = {
  lifetime: false,
  subscription: null,
  rewardedSlotUntil: null,
  verifiedAt: 0,
  source: 'none',
};

export function effectiveTier(e: EntitlementState, now: number): Tier {
  if (e.subscription && now < e.subscription.expiresAt + SUBSCRIPTION_GRACE_MS) return 'cloud';
  return e.lifetime ? 'pro' : 'free';
}

export function presetLimit(e: EntitlementState, now: number): number {
  if (effectiveTier(e, now) !== 'free') return Infinity;
  const bonus = e.rewardedSlotUntil !== null && now < e.rewardedSlotUntil ? 1 : 0;
  return FREE_LIMITS.presets + bonus;
}

export type LimitResult = { ok: true } | { ok: false; reason: 'preset_limit' | 'page_limit' | 'computer_limit'; limit: number };

/** 프리셋 개수 제한. 지금은 꺼 둔다(구독 없이 무제한, 사용자 결정 2026-12-08). 다시 켜려면 true. */
export const PRESET_LIMIT_ENABLED = false;

/** 만들기만 막는다. 이미 있는 프리셋은 한도를 넘어도 계속 실행·삭제할 수 있다. */
export function canCreatePreset(e: EntitlementState, now: number, existing: number, enforce = PRESET_LIMIT_ENABLED): LimitResult {
  if (!enforce) return { ok: true };
  const limit = presetLimit(e, now);
  return existing < limit ? { ok: true } : { ok: false, reason: 'preset_limit', limit };
}

export function canAddPage(e: EntitlementState, now: number, existing: number): LimitResult {
  if (effectiveTier(e, now) !== 'free' || existing < FREE_LIMITS.pages) return { ok: true };
  return { ok: false, reason: 'page_limit', limit: FREE_LIMITS.pages };
}

/** 무료는 Windows 1대 + Mac 1대. */
export function canAddComputer(e: EntitlementState, now: number, existing: Pick<Computer, 'platform'>[], platform: Platform): LimitResult {
  if (effectiveTier(e, now) !== 'free') return { ok: true };
  const same = existing.filter((c) => c.platform === platform).length;
  return same < FREE_LIMITS.computersPerPlatform
    ? { ok: true }
    : { ok: false, reason: 'computer_limit', limit: FREE_LIMITS.computersPerPlatform };
}

export function grantRewardedSlot(e: EntitlementState, now: number): EntitlementState {
  return { ...e, rewardedSlotUntil: now + REWARDED_SLOT_MS };
}

// ── 광고 ────────────────────────────────────────────────────────────────

/** 광고 종류는 이 둘뿐이다. 전면·앱 오프닝 광고는 타입에 없으므로 호출할 방법이 없다. */
export type AdKind = 'banner' | 'rewarded';
export type Screen = 'launch' | 'home' | 'computers' | 'lights' | 'editor' | 'pairing' | 'settings' | 'history' | 'paywall';

const BANNER_SCREENS: Screen[] = ['settings', 'history'];
const REWARDED_SCREENS: Screen[] = ['editor', 'settings', 'paywall'];

export function canShowAd(q: {
  kind: AdKind;
  screen: Screen;
  tier: Tier;
  surface: 'mobile' | 'desktop';
  /** 사용자가 광고 버튼을 직접 눌렀는가 */
  userInitiated: boolean;
  /** 프리셋 실행 중인가 */
  runActive: boolean;
}): boolean {
  if (q.surface === 'desktop' || q.tier !== 'free' || q.runActive) return false;
  if (q.kind === 'banner') return BANNER_SCREENS.includes(q.screen);
  return q.userInitiated && REWARDED_SCREENS.includes(q.screen);
}

// ── 로그 마스킹 ──────────────────────────────────────────────────────────

const SECRET_FIELD =
  /("?(?:[\w-]*(?:key|secret|token|nonce|sig|psk|password|authorization|username|recovery)[\w-]*)"?\s*[:=]\s*"?)([^"\s,}&]+)/gi;
const LONG_HEX = /\b[0-9a-fA-F]{32,}\b/g;
const LONG_B64 = /[A-Za-z0-9+/_-]{40,}={0,2}/g;
const BEARER = /(\b(?:Bearer|Basic)\s+)[^\s"',}]+/gi;
const JWT = /\beyJ[\w-]+\.[\w-]+(?:\.[\w-]+)?/g;
const RECOVERY =/\b(?:[0-9A-Z]{4}-){12}[0-9A-Z]{4}\b/g;

/** 페어링 키·Bridge 키·세션 토큰이 로그와 오류 보고에 남지 않게 가린다. */
export function maskSecrets(text: string): string {
  return text
    .replace(RECOVERY, '[복구 코드 가림]')
    .replace(BEARER, '$1***')
    .replace(JWT, '***')
    .replace(SECRET_FIELD, '$1***')
    .replace(LONG_HEX, '***')
    .replace(LONG_B64, '***');
}

export type LogSink = (level: 'info' | 'warn' | 'error', line: string) => void;

/** 모든 로그는 이 함수를 거친다. 인자는 문자열로 만든 뒤 가린다. */
export function createLogger(sink: LogSink) {
  const write = (level: 'info' | 'warn' | 'error', parts: unknown[]) =>
    sink(
      level,
      maskSecrets(
        parts
          .map((p) => (p instanceof Error ? `${p.name}: ${p.message}` : typeof p === 'string' ? p : JSON.stringify(p)))
          .join(' '),
      ),
    );
  return {
    info: (...parts: unknown[]) => write('info', parts),
    warn: (...parts: unknown[]) => write('warn', parts),
    error: (...parts: unknown[]) => write('error', parts),
  };
}
