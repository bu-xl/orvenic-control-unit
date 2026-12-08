import { z } from 'zod';

/** 저장·전송 데이터의 스키마 버전. 필드를 바꾸면 올리고 core의 마이그레이션을 추가한다. */
export const SCHEMA_VERSION = 1;

const id = z.string().min(1).max(80);
const hex32 = z.string().regex(/^[0-9a-f]{64}$/);
const pct = z.number().min(0).max(100);
const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const Platform = z.enum(['windows', 'macos']);
export type Platform = z.infer<typeof Platform>;

export const Tier = z.enum(['free', 'pro', 'cloud']);
export type Tier = z.infer<typeof Tier>;

export const Locale = z.enum(['ko', 'en']);
export type Locale = z.infer<typeof Locale>;

// ── 컴퓨터 ──────────────────────────────────────────────────────────────

export const Computer = z.object({
  id,
  name: z.string().min(1).max(60),
  platform: Platform,
  /** 데스크톱의 Ed25519 식별 공개키. 재연결 때 같은 기기인지 이 값으로 확인한다. */
  pubkey: hex32,
  ips: z.array(z.string()),
  port: z.number().int().min(1).max(65535),
  pairedAt: z.number(),
});
export type Computer = z.infer<typeof Computer>;

export const AudioOutput = z.object({
  /** OS가 주는 안정적인 장치 식별자 (Windows endpoint id, macOS device UID) */
  id: z.string().min(1),
  name: z.string(),
  kind: z.enum(['speaker', 'headset', 'hdmi', 'other']),
  connected: z.boolean(),
});
export type AudioOutput = z.infer<typeof AudioOutput>;

/** 폰에는 id와 이름만 보낸다. 실행 경로는 데스크톱 밖으로 나가지 않는다. */
export const AllowedApp = z.object({ id, name: z.string().min(1).max(60), kind: z.enum(['app', 'url']) });
export type AllowedApp = z.infer<typeof AllowedApp>;

export const ComputerState = z.object({
  outputs: z.array(AudioOutput),
  defaultOutputId: z.string().nullable(),
  volume: pct,
  muted: z.boolean(),
  /** null = 입력 장치 없음 */
  micMuted: z.boolean().nullable(),
  apps: z.array(AllowedApp),
  /** false면 이 PC는 기본 출력 전환을 지원하지 않는다 → `PC 소리 설정 열기` 안내 */
  canSwitchOutput: z.boolean(),
  checkedAt: z.number(),
});
export type ComputerState = z.infer<typeof ComputerState>;

// ── 조명 ────────────────────────────────────────────────────────────────

export const Light = z.object({
  id,
  name: z.string().min(1).max(60),
  transport: z.enum(['ble', 'bridge']),
  /** BLE 주변기기 id 또는 Hue 리소스 id */
  remoteId: z.string().min(1),
  bridgeId: z.string().optional(),
  /** 신뢰할 수 있는 고유 식별자(Zigbee/BLE MAC 기반). 중복 병합에만 쓴다. */
  uniqueId: z.string().optional(),
  model: z.string().optional(),
  caps: z.object({ brightness: z.boolean(), color: z.boolean() }),
  /** BLE 조명을 맡은 폰 */
  hostPhoneId: z.string().optional(),
  /** 같은 조명으로 확인해 합친 다른 경로의 remoteId. 다시 검색돼도 새 조명으로 추가하지 않는다. */
  aliases: z.array(z.string()).optional(),
});
export type Light = z.infer<typeof Light>;

export const LightState = z.object({
  on: z.boolean(),
  brightness: pct,
  color: hexColor.nullable(),
  reachable: z.boolean(),
  checkedAt: z.number(),
});
export type LightState = z.infer<typeof LightState>;

export const LightPatch = z
  .object({ on: z.boolean().optional(), brightness: pct.optional(), color: hexColor.optional() })
  .refine((p) => p.on !== undefined || p.brightness !== undefined || p.color !== undefined, 'empty patch');
export type LightPatch = z.infer<typeof LightPatch>;

export const LightGroup = z.object({ id, name: z.string().min(1).max(60), lightIds: z.array(id) });
export type LightGroup = z.infer<typeof LightGroup>;

export const Bridge = z.object({ id, name: z.string(), ip: z.string() });
export type Bridge = z.infer<typeof Bridge>;

// ── 프리셋 ──────────────────────────────────────────────────────────────

export const Action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('audio.setOutput'), computerId: id, outputId: z.string().min(1), outputName: z.string() }),
  z.object({ type: z.literal('audio.setVolume'), computerId: id, volume: pct }),
  z.object({ type: z.literal('audio.setMute'), computerId: id, muted: z.boolean() }),
  z.object({ type: z.literal('mic.setMute'), computerId: id, muted: z.boolean() }),
  z.object({ type: z.literal('app.launch'), computerId: id, appId: id, appName: z.string() }),
  z.object({
    type: z.literal('light.set'),
    target: z.object({ kind: z.enum(['light', 'group']), id }),
    patch: LightPatch,
  }),
  z.object({ type: z.literal('hue.scene'), bridgeId: id, sceneId: z.string().min(1), sceneName: z.string() }),
]);
export type Action = z.infer<typeof Action>;

export const Step = z.object({
  id,
  action: Action,
  /** 같은 PC의 바로 앞 동작이 성공해야 실행한다 (예: 헤드셋 전환 → Steam) */
  requiresPrevious: z.boolean(),
});
export type Step = z.infer<typeof Step>;

export const Preset = z.object({
  id,
  name: z.string().min(1).max(40),
  icon: z.string().min(1).max(30),
  steps: z.array(Step).max(24),
  page: z.number().int().min(0),
  order: z.number().int().min(0),
  /** 이 프리셋을 즐겨찾기로 복사해 둔 컴퓨터 id */
  favoriteOn: z.array(id),
  updatedAt: z.number(),
});
export type Preset = z.infer<typeof Preset>;

// ── 실행 결과 ────────────────────────────────────────────────────────────

export const ItemStatus = z.enum([
  'running',
  'done',
  'partial',
  'sent_unverified',
  'disconnected',
  'needs_check',
  'unsupported',
]);
export type ItemStatus = z.infer<typeof ItemStatus>;

export const Reason = z.enum([
  'output_unavailable',
  'prerequisite_failed',
  'not_applied',
  'phone_required',
  'asleep',
  'light_unreachable',
  'color_unsupported',
  'not_allowed',
  'timeout',
  'other_computer',
  'ble_remote',
  'bridge_unlinked',
  'switch_unsupported',
]);
export type Reason = z.infer<typeof Reason>;

export const RunItem = z.object({
  /** stepId 또는 stepId:lightId (그룹은 조명마다 한 항목) */
  key: z.string(),
  stepId: id,
  actionType: z.string(),
  targetKind: z.enum(['computer', 'light', 'bridge']),
  targetId: id,
  targetName: z.string(),
  /** 화면 표시용 값 (출력 이름, 볼륨, 앱 이름 등) */
  detail: z.string(),
  status: ItemStatus,
  reason: Reason.optional(),
  notes: z.array(Reason),
  attempts: z.number().int(),
  /** 되돌리기에 쓸 값. 확인된 설정에만 채운다. */
  undo: z.object({ before: z.unknown(), after: z.unknown() }).optional(),
});
export type RunItem = z.infer<typeof RunItem>;

export const Run = z.object({
  id,
  presetId: id,
  presetName: z.string(),
  /** 실행 시점의 동작 목록. 이후 프리셋을 고쳐도 재시도·되돌리기는 이 목록을 따른다. */
  steps: z.array(Step),
  startedAt: z.number(),
  finishedAt: z.number().nullable(),
  status: ItemStatus,
  items: z.array(RunItem),
  undoneAt: z.number().optional(),
});
export type Run = z.infer<typeof Run>;

// ── 저장 스냅샷 ──────────────────────────────────────────────────────────

export const Settings = z.object({
  locale: Locale,
  bleHostPhoneId: z.string().nullable(),
  pages: z.array(z.string().min(1).max(20)).min(1),
  selectedComputerId: z.string().nullable(),
});
export type Settings = z.infer<typeof Settings>;

export const Snapshot = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  computers: z.array(Computer),
  lights: z.array(Light),
  groups: z.array(LightGroup),
  bridges: z.array(Bridge),
  presets: z.array(Preset),
  runs: z.array(Run),
  settings: Settings,
});
export type Snapshot = z.infer<typeof Snapshot>;

/** 폰이 데스크톱에 복사해 주는 즐겨찾기 묶음 */
export const FavoritesBundle = z.object({
  presets: z.array(Preset),
  lights: z.array(Light),
  groups: z.array(LightGroup),
  bridges: z.array(Bridge),
  fromPhoneId: id,
  sentAt: z.number(),
});
export type FavoritesBundle = z.infer<typeof FavoritesBundle>;

/** 폰이 자기 식별키로 서명한 요금제 증명. 데스크톱은 페어링된 폰의 공개키로 검증한다. */
export const EntitlementProof = z.object({
  tier: Tier,
  phoneId: id,
  issuedAt: z.number(),
  expiresAt: z.number(),
  sig: z.string().regex(/^[0-9a-f]{128}$/),
});
export type EntitlementProof = z.infer<typeof EntitlementProof>;

// ── QR ──────────────────────────────────────────────────────────────────

export const QrPayload = z.object({
  v: z.literal(1),
  id,
  name: z.string().min(1).max(60),
  platform: Platform,
  ips: z.array(z.string()).min(1),
  port: z.number().int().min(1).max(65535),
  nonce: hex32,
  pub: hex32,
  /** 만료 시각(ms). 발급 후 60초. */
  exp: z.number(),
});
export type QrPayload = z.infer<typeof QrPayload>;
