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

export const tone = { ok: '#34D399', warn: '#FBBF24', err: '#F87171', info: '#38BDF8', muted: '#94A3B8' } as const;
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
