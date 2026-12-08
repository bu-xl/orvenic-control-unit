/** 여러 화면이 함께 쓰는 작은 부품과 화면 컨텍스트 */
import { createContext, useContext, useState, type CSSProperties, type ReactNode } from 'react';
import {
  BookOpen,
  Briefcase,
  Coffee,
  Film,
  Gamepad2,
  Headphones,
  LayoutGrid,
  Mic,
  Monitor,
  Moon,
  Music,
  Sun,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { reasonLabel, statusLabel, type App, type AppState, type MessageKey, type PresetIconName } from '@orvenic/core';
import type { ItemStatus, Locale, Reason } from '@orvenic/protocol';
import { ambientGlow, iconStroke, statusTone, type Tone } from '@orvenic/ui-tokens';
import type { Backend, PhoneInfo } from './backend';

export interface Ui {
  app: App;
  state: AppState;
  backend: Backend;
  os: 'windows' | 'macos';
  /** 이 컴퓨터의 id */
  localId: string;
  locale: Locale;
  tr: (key: MessageKey, params?: Record<string, string | number>) => string;
  phones: PhoneInfo[];
  reloadPhones: () => void;
  relayConnected: boolean;
}

export const UiContext = createContext<Ui | null>(null);

export function useUi(): Ui {
  const ui = useContext(UiContext);
  if (!ui) throw new Error('UiContext is missing');
  return ui;
}

export function Icon({ of: Shape, size = 14 }: { of: LucideIcon; size?: number }) {
  return <Shape size={size} strokeWidth={iconStroke} aria-hidden />;
}

const PRESET_ICON: Record<PresetIconName, LucideIcon> = {
  'gamepad-2': Gamepad2,
  briefcase: Briefcase,
  moon: Moon,
  film: Film,
  music: Music,
  headphones: Headphones,
  mic: Mic,
  sun: Sun,
  coffee: Coffee,
  'book-open': BookOpen,
  monitor: Monitor,
  zap: Zap,
};

export function PresetIcon({ name, size = 15 }: { name: string; size?: number }) {
  // 더 새 버전의 폰 앱이 모르는 아이콘 이름을 보낼 수 있다 → 기본 모양으로 그린다.
  return <Icon of={(PRESET_ICON as Record<string, LucideIcon | undefined>)[name] ?? LayoutGrid} size={size} />;
}

/**
 * 켜진 조명의 색과 밝기대로 화면 뒤에 빛이 번진다. 조명을 끄면 같은 자리에서 서서히 사라진다.
 * 위치·세기 계산은 모바일과 같은 함수(ambientGlow)를 쓴다.
 */
export function Ambient() {
  const { state } = useUi();
  const spots = ambientGlow(
    state.data.lights.map((light) => {
      const s = state.lightStates[light.id];
      return { id: light.id, color: light.caps.color ? (s?.color ?? null) : null, brightness: s?.brightness ?? 0, on: Boolean(s?.on), reachable: Boolean(s?.reachable) };
    }),
  );
  return (
    <div className="ambient" aria-hidden>
      {spots.map((spot, index) => (
        <i
          key={spot.id}
          style={
            {
              '--x': `${spot.x * 100}%`,
              '--y': `${spot.y * 100}%`,
              '--r': spot.radius,
              '--i': index,
              '--glow': `rgb(${spot.rgb.join(' ')} / ${spot.alpha})`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

/** 상태는 색 배지가 아니라 작은 점 + 글자로 보여 준다. */
export function Status({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`status-inline ${tone}`}>{children}</span>;
}

export function ItemStatusLabel({ status }: { status: ItemStatus }) {
  const { locale } = useUi();
  return <Status tone={statusTone[status]}>{statusLabel(locale, status)}</Status>;
}

export function ReasonLine({ reason }: { reason: Reason | undefined }) {
  const { locale } = useUi();
  return reason ? <div className="reason-line">{reasonLabel(locale, reason)}</div> : null;
}

export function Switch({ on, label, disabled, onToggle }: { on: boolean; label: string; disabled?: boolean; onToggle: () => void }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={`os-switch ${on ? 'on' : ''}`} onClick={onToggle} />;
}

/** 끄는 동안에는 화면 값만 바꾸고, 손을 떼면 한 번만 기기에 보낸다. */
export function Slider({ value, label, disabled, onCommit }: { value: number; label: string; disabled?: boolean; onCommit: (value: number) => Promise<void> }) {
  const [drag, setDrag] = useState<number | null>(null);
  const commit = () => {
    if (drag === null) return;
    if (drag === value) setDrag(null);
    // 기기가 실제로 받아들인 값이 돌아온 뒤에 끌던 값을 놓는다(실패하면 원래 값으로 돌아간다).
    else void onCommit(drag).finally(() => setDrag(null));
  };
  // 끄는 동안 바 옆 숫자도 같이 바뀐다.
  return (
    <span className="slider-field">
      <input
        type="range"
        min={0}
        max={100}
        className="tactile-slider"
        aria-label={label}
        disabled={disabled}
        value={drag ?? value}
        onChange={(e) => setDrag(Number(e.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
      <span className="mono slider-value" aria-hidden="true">{drag ?? value}%</span>
    </span>
  );
}

export function Card({ title, aside, children }: { title?: ReactNode; aside?: ReactNode; children: ReactNode }) {
  const { os } = useUi();
  return (
    <section className={os === 'windows' ? 'win-card' : 'mac-card'}>
      {(title || aside) && (
        <div className="card-head">
          <strong>{title}</strong>
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

export function Btn({
  children,
  primary,
  disabled,
  label,
  pressed,
  onClick,
  type = 'button',
}: {
  children: ReactNode;
  primary?: boolean;
  disabled?: boolean;
  /** 글자 없이 아이콘만 있는 버튼의 이름 */
  label?: string;
  /** 켜고 끄는 버튼의 현재 상태 */
  pressed?: boolean;
  onClick?: () => void;
  type?: 'button' | 'submit';
}) {
  const { os } = useUi();
  return (
    <button type={type} className={`${os === 'windows' ? 'win-btn' : 'mac-btn'} ${primary ? 'primary' : ''}`} disabled={disabled} aria-label={label} aria-pressed={pressed} title={label} onClick={onClick}>
      {children}
    </button>
  );
}

/** 되돌리기 확인 창에 보여 줄 값. 볼륨·밝기는 %, 켜짐/꺼짐, 그 밖에는 이름 그대로. */
export function formatValue(value: unknown, tr: Ui['tr']): string {
  if (typeof value === 'boolean') return tr(value ? 'lights.on' : 'lights.off');
  if (typeof value === 'number') return `${value}%`;
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    return Object.values(value)
      .filter((v) => v !== null && v !== undefined)
      .map((v) => formatValue(v, tr))
      .join(' · ');
  }
  return '–';
}

/** 반투명(유리) 창 켜기/끄기. 이 PC에만 해당하는 화면 취향이라 동기화하지 않고 localStorage에 둔다. */
export const GLASS_KEY = 'orvenic.glass';
export function applyGlass(on: boolean): boolean {
  document.documentElement.dataset.glass = on ? 'on' : 'off';
  localStorage.setItem(GLASS_KEY, on ? 'on' : 'off');
  return on;
}
