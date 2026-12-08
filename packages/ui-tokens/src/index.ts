/**
 * 디자인 토큰 (design/styles/tokens.css v0.2와 같은 값).
 * 데스크톱은 CSS 변수를 그대로 쓰고, 모바일(React Native)은 이 객체를 쓴다.
 */
import type { ItemStatus } from '@orvenic/protocol';

/** 액센트는 Signal Amber 하나. 다른 강조색을 추가하지 않는다. */
export const brand = {
  accent: '#F59E0B',
  accentBright: '#FFBE42',
  accentDeep: '#D97706',
  onAccent: '#181002',
  bg: '#07090E',
} as const;

/**
 * 상태 색. 화면에 색을 내는 것은 앰버 액센트·오류·경고와 실제 조명 빛뿐이다.
 * 진행 중(info)은 색 대신 밝은 회색으로 둔다. 초록·빨강도 채도를 낮춰 조명 빛과 다투지 않게 한다.
 */
export const tone = { ok: '#5FC79A', warn: '#F2B544', err: '#EE7B6E', info: '#C9D1DE', muted: '#7D8696' } as const;
export type Tone = keyof typeof tone;

export const statusTone: Record<ItemStatus, Tone> = {
  running: 'info',
  done: 'ok',
  partial: 'warn',
  sent_unverified: 'warn',
  needs_check: 'warn',
  disconnected: 'err',
  unsupported: 'muted',
};

/**
 * 상태 표시 규격: 테두리·배경 없는 점 + 문구. 색만으로 상태를 전달하지 않도록 문구를 항상 함께 쓴다.
 * 유색 배경 + 유색 테두리 + 캡슐 모양 배지는 쓰지 않는다(findStyleViolations가 검사).
 */
export const statusDot = { size: 6, gap: 6 } as const;
/** 허용되는 유일한 칩: 앱 목록용 무채색 평면 칩 */
export const neutralChip = { background: 'rgba(255,255,255,0.08)', radius: 6 } as const;
export const iconStroke = 1.6;

export const fonts = {
  mono: 'JetBrains Mono',
  sans: 'Pretendard Variable',
} as const;

export interface MobileTheme {
  card: string;
  cardElevated: string;
  /** 투명도 줄이기가 켜졌을 때의 불투명 대체색 */
  cardOpaque: string;
  cardElevatedOpaque: string;
  border: string;
  rim: string;
  text: string;
  text2: string;
  text3: string;
  radiusCard: number;
  radiusPad: number;
  radiusControl: number;
  /** 눌린·선택된 표면. 무채색으로 둔다. */
  selected: string;
}

export const mobileThemes: Record<'ios' | 'android', MobileTheme> = {
  ios: {
    card: 'rgba(255,255,255,0.10)',
    cardElevated: 'rgba(255,255,255,0.16)',
    cardOpaque: '#1B1E28',
    cardElevatedOpaque: '#232836',
    border: 'rgba(255,255,255,0.24)',
    rim: 'rgba(255,255,255,0.28)',
    text: '#FFFFFF',
    text2: 'rgba(248,250,252,0.76)',
    text3: 'rgba(226,232,240,0.52)',
    radiusCard: 24,
    radiusPad: 26,
    radiusControl: 14,
    selected: 'rgba(255,255,255,0.22)',
  },
  android: {
    card: 'rgba(218,230,255,0.11)',
    cardElevated: 'rgba(235,242,255,0.17)',
    cardOpaque: '#1E2230',
    cardElevatedOpaque: '#262C3D',
    border: 'rgba(214,226,255,0.20)',
    rim: 'rgba(214,226,255,0.12)',
    text: '#F4F7FF',
    text2: 'rgba(216,225,244,0.74)',
    text3: 'rgba(216,225,244,0.50)',
    radiusCard: 26,
    radiusPad: 28,
    radiusControl: 16,
    selected: 'rgba(235,242,255,0.24)',
  },
};

export interface Layout {
  /** 프리셋 패드 열 수 */
  columns: number;
  /** 왼쪽 레일(탭 + 컴퓨터 선택)을 쓰는가. false면 하단 탭바. */
  rail: boolean;
  /** 레일 옆에 목록과 상세를 나란히 놓을 만큼 넓은가 */
  twoPane: boolean;
}

const PAD_MIN = 168;
const RAIL = 88;

/**
 * 배치는 창 크기와 글자 크기로 정한다. 세로·가로라는 방향 값으로 열 수를 고정하지 않는다.
 * 글자가 커지면(fontScale↑) 같은 폭에서도 열이 줄고, 가로여도 폭이 모자라면 레일을 접는다.
 */
export function layoutFor(width: number, height: number, fontScale = 1): Layout {
  const scale = Math.max(1, fontScale);
  const rail = width > height && width / scale >= 560;
  const content = (rail ? width - RAIL : width) / scale;
  return {
    columns: Math.max(1, Math.min(4, Math.floor(content / PAD_MIN))),
    rail,
    twoPane: rail && content >= 700,
  };
}

// ── 디자인 규칙 검사 ─────────────────────────────────────────────────────

export interface StyleViolation {
  rule: 'colored_pill_badge' | 'purple' | 'emoji';
  excerpt: string;
}

const PILL = /(?:border-?radius|borderRadius)["']?\s*:\s*["']?(\d{2,})|rounded-full/;
const STATUS_RGB = '52,\\s*211,\\s*153|251,\\s*191,\\s*36|248,\\s*113,\\s*113|56,\\s*189,\\s*248|245,\\s*158,\\s*11|255,\\s*190,\\s*66';
const TINTED_BG = new RegExp(
  `background(?:-color|Color)?["']?\\s*:[^;,}]*(?:rgba\\(\\s*(?:${STATUS_RGB})|--(?:status|brand)[\\w-]*soft|[sS]oft\\b|\\b(?:tone|statusTone)[.\\[])`,
);
const TAILWIND_BADGE = /rounded-full[^"'`]*\bbg-(?:emerald|green|amber|yellow|red|rose|sky|blue|orange)-|bg-(?:emerald|green|amber|yellow|red|rose|sky|blue|orange)-[^"'`]*rounded-full/;
const PURPLE = /#(?:8b5cf6|a855f7|7c3aed|9333ea|6d28d9|c084fc|a78bfa)\b|\b(?:purple|violet|fuchsia)-\d{2,3}\b/i;
const EMOJI = /\p{Extended_Pictographic}️?/u;

/**
 * 소스 한 파일에서 금지 패턴을 찾는다.
 * - 캡슐 모양(radius ≥ 99) + 상태·액센트 색을 옅게 깐 배경 = "AI 스타일 필 배지"
 * - 보라 계열 색, 이모지 아이콘
 * 중립 유리 캡슐(탭바, PC 전환기)과 무채색 칩은 걸리지 않는다.
 */
export function findStyleViolations(source: string): StyleViolation[] {
  const found: StyleViolation[] = [];
  const blocks = source.match(/\{[^{}]*\}/g) ?? [];
  for (const block of blocks) {
    const radius = block.match(PILL);
    const isPill = radius !== null && (radius[1] === undefined || Number(radius[1]) >= 99);
    if (isPill && TINTED_BG.test(block)) found.push({ rule: 'colored_pill_badge', excerpt: clip(block) });
  }
  const tailwind = source.match(TAILWIND_BADGE);
  if (tailwind) found.push({ rule: 'colored_pill_badge', excerpt: clip(tailwind[0]) });
  const purple = source.match(PURPLE);
  if (purple) found.push({ rule: 'purple', excerpt: purple[0] });
  // 문자열·JSX 텍스트의 이모지. © ® ™ 같은 기호는 아이콘이 아니므로 제외한다.
  const emoji = source.replace(/[©®™]/g, '').match(EMOJI);
  if (emoji) found.push({ rule: 'emoji', excerpt: emoji[0] });
  return found;
}

const clip = (s: string) => s.replace(/\s+/g, ' ').slice(0, 140);

// ── 조명 빛 번짐 ──────────────────────────────────────────────────────────

export interface GlowSource {
  id: string;
  /** #RRGGBB. 색을 못 바꾸는 조명이거나 아직 모르면 null → 따뜻한 흰빛으로 그린다. */
  color: string | null;
  /** 0~100 */
  brightness: number;
  on: boolean;
  reachable: boolean;
}

export interface GlowSpot {
  id: string;
  /** 화면 안 위치(0~1). 조명 목록 순서로 정해져서, 다른 조명을 꺼도 자리가 바뀌지 않는다. */
  x: number;
  y: number;
  /** 화면의 긴 변에 대한 반지름 비율 */
  radius: number;
  rgb: readonly [number, number, number];
  /** 0이면 꺼진 조명. 사라질 때도 서서히 꺼지도록 지우지 않고 0으로 둔다. */
  alpha: number;
}

/** 2700K 전구색에 가까운 빛 */
export const WARM_WHITE = '#FFD3A0';
/** 방의 가장자리·모서리에 조명이 놓인 것처럼 퍼뜨린다. 가운데(내용 영역)는 비워 둔다. */
const GLOW_ANCHORS: readonly (readonly [number, number])[] = [
  [0.12, 0.1],
  [0.9, 0.16],
  [0.82, 0.94],
  [0.16, 0.88],
  [0.52, 0.02],
  [0.5, 1],
];
/** 한 화면에 동시에 번지는 빛의 수. 넘으면 밝은 조명부터 고른다. */
export const MAX_GLOWS = GLOW_ANCHORS.length;

function rgbOf(hex: string): readonly [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** 켜져 있고 닿는 조명의 색·밝기대로 배경에 번질 빛을 계산한다. */
export function ambientGlow(sources: readonly GlowSource[]): GlowSpot[] {
  const lit = sources
    .filter((s) => s.on && s.reachable)
    .sort((a, b) => b.brightness - a.brightness)
    .slice(0, MAX_GLOWS)
    .map((s) => s.id);
  return sources.map((s, index) => {
    const anchor = GLOW_ANCHORS[index % GLOW_ANCHORS.length]!;
    // 조명이 자리 수보다 많으면 한 바퀴 돌 때마다 조금씩 안쪽으로 비켜 겹치지 않게 한다.
    const lap = Math.floor(index / GLOW_ANCHORS.length);
    const level = Math.min(100, Math.max(0, s.brightness)) / 100;
    const shown = lit.includes(s.id);
    const rgb = rgbOf(s.color ?? WARM_WHITE);
    // 밝은 색(흰빛)은 같은 세기라도 화면을 하얗게 바래게 해 글자 대비를 떨어뜨린다 → 밝을수록 덜 번지게 한다.
    const luminance = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
    return {
      id: s.id,
      x: anchor[0] + (0.5 - anchor[0]) * 0.18 * lap,
      y: anchor[1] + (0.5 - anchor[1]) * 0.18 * lap,
      radius: Math.round((0.38 + 0.3 * level) * 100) / 100,
      rgb,
      alpha: shown ? Math.round((0.24 + 0.46 * level) * (1 - 0.45 * luminance) * 100) / 100 : 0,
    };
  });
}
