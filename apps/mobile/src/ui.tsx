/** 모바일 화면이 함께 쓰는 부품. 색·간격은 @orvenic/ui-tokens와 데스크톱 화면 규칙을 따른다. */
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import { BlurView } from 'expo-blur';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import RNSlider from '@react-native-community/slider';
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
} from 'lucide-react-native';
import { reasonLabel, statusLabel, type App, type AppState, type MessageKey, type PresetIconName } from '@orvenic/core';
import type { ItemStatus, Locale, Reason } from '@orvenic/protocol';
import { ambientGlow, brand, iconStroke, statusTone, tone, type Layout, type Tone } from '@orvenic/ui-tokens';
import type { MobileBackend } from './backend';

/** 바탕은 무채색 흑연. 화면의 색은 앰버 액센트·상태와 조명 빛뿐이다. */
export const c = {
  bg: '#15171C',
  text: '#EEF1F6',
  text2: 'rgba(238,241,246,0.66)',
  text3: 'rgba(238,241,246,0.44)',
  line: 'rgba(255,255,255,0.09)',
  lineTop: 'rgba(255,255,255,0.18)',
  surface: 'rgba(30,33,41,0.62)',
  surfaceSolid: '#1E2129',
  fill: 'rgba(255,255,255,0.06)',
  fillStrong: 'rgba(255,255,255,0.11)',
} as const;
export const radius = { pad: 14, card: 18, ctrl: 10 } as const;

export interface Ui {
  app: App;
  state: AppState;
  backend: MobileBackend;
  locale: Locale;
  tr: (key: MessageKey, params?: Record<string, string | number>) => string;
  layout: Layout;
  /** OS의 '투명도 줄이기'가 켜져 있으면 유리 대신 불투명 면을 쓴다. */
  solid: boolean;
  /** 실제 기기와 데모 사이를 바꾼다. 웹 미리보기는 항상 데모다. */
  setDemoMode: (on: boolean) => void;
}

export const UiContext = createContext<Ui | null>(null);
export function useUi(): Ui {
  const ui = useContext(UiContext);
  if (!ui) throw new Error('UiContext is missing');
  return ui;
}

export function useReduceTransparency(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (Platform.OS === 'web') {
      // react-native-web에는 이 API가 없다. 브라우저의 같은 설정을 본다.
      const query = window.matchMedia('(prefers-reduced-transparency: reduce)');
      setOn(query.matches);
      const change = (e: MediaQueryListEvent) => setOn(e.matches);
      query.addEventListener('change', change);
      return () => query.removeEventListener('change', change);
    }
    void AccessibilityInfo.isReduceTransparencyEnabled().then(setOn, () => setOn(false));
    const sub = AccessibilityInfo.addEventListener('reduceTransparencyChanged', setOn);
    return () => sub.remove();
  }, []);
  return on;
}

export function Icon({ of: Shape, size = 18, color = c.text }: { of: LucideIcon; size?: number; color?: string }) {
  return <Shape size={size} color={color} strokeWidth={iconStroke} />;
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
export function presetIcon(name: string): LucideIcon {
  // 더 새 버전이 보낸 모르는 이름은 기본 모양으로 그린다.
  return (PRESET_ICON as Record<string, LucideIcon | undefined>)[name] ?? LayoutGrid;
}

/** 켜진 조명의 색·밝기대로 화면 뒤에 빛이 번진다. 데스크톱과 같은 ambientGlow를 쓴다. */
export function Ambient() {
  const { state } = useUi();
  const { width, height } = useWindowDimensions();
  const long = Math.max(width, height);
  const spots = ambientGlow(
    state.data.lights.map((light) => {
      const s = state.lightStates[light.id];
      return { id: light.id, color: light.caps.color ? (s?.color ?? null) : null, brightness: s?.brightness ?? 0, on: Boolean(s?.on), reachable: Boolean(s?.reachable) };
    }),
  ).filter((s) => s.alpha > 0);
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Svg width={width} height={height}>
        <Defs>
          {spots.map((s) => (
            <RadialGradient key={s.id} id={`g-${s.id}`} cx={s.x * width} cy={s.y * height} r={s.radius * long} gradientUnits="userSpaceOnUse">
              <Stop offset="0" stopColor={`rgb(${s.rgb.join(',')})`} stopOpacity={s.alpha} />
              <Stop offset="0.46" stopColor={`rgb(${s.rgb.join(',')})`} stopOpacity={s.alpha * 0.42} />
              <Stop offset="1" stopColor={`rgb(${s.rgb.join(',')})`} stopOpacity={0} />
            </RadialGradient>
          ))}
        </Defs>
        {spots.map((s) => (
          <Rect key={s.id} x={0} y={0} width={width} height={height} fill={`url(#g-${s.id})`} />
        ))}
      </Svg>
    </View>
  );
}

/**
 * 유리 면. iOS 26 이상은 시스템 Liquid Glass, 그 밖의 iOS는 블러, Android·웹·투명도 줄이기는 불투명에 가까운 면.
 */
export function Glass({ children, style, strong }: { children: ReactNode; style?: StyleProp<ViewStyle>; strong?: boolean }) {
  const { solid } = useUi();
  const frame = [styles.glass, style];
  if (!solid && Platform.OS === 'ios' && isLiquidGlassAvailable()) {
    return (
      <GlassView glassEffectStyle="regular" colorScheme="dark" style={frame}>
        {children}
      </GlassView>
    );
  }
  if (!solid && Platform.OS === 'ios') {
    return (
      <BlurView intensity={strong ? 60 : 40} tint="dark" style={[frame, { overflow: 'hidden' }]}>
        {children}
      </BlurView>
    );
  }
  return <View style={[frame, { backgroundColor: solid ? c.surfaceSolid : c.surface }]}>{children}</View>;
}

export function Card({ title, aside, children, style }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <Glass style={[styles.card, style]}>
      {(title || aside) && (
        <View style={styles.cardHead}>
          {typeof title === 'string' ? <Text style={styles.cardTitle}>{title}</Text> : title}
          {aside}
        </View>
      )}
      {children}
    </Glass>
  );
}

/** 상태: 6px 점 + 문구. 색 배경·테두리 배지는 쓰지 않는다. */
export function Status({ tone: t, children }: { tone: Tone; children: ReactNode }) {
  return (
    <View style={styles.status}>
      <View style={[styles.dot, { backgroundColor: tone[t] }]} />
      <Text style={styles.statusText}>{children}</Text>
    </View>
  );
}
export function ItemStatusLabel({ status }: { status: ItemStatus }) {
  const { locale } = useUi();
  return <Status tone={statusTone[status]}>{statusLabel(locale, status)}</Status>;
}
export function ReasonLine({ reason }: { reason: Reason | undefined }) {
  const { locale } = useUi();
  return reason ? <Text style={styles.reason}>{reasonLabel(locale, reason)}</Text> : null;
}

export function Btn({
  children,
  onPress,
  primary,
  disabled,
  label,
  pressed: on,
  style,
}: {
  children: ReactNode;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
  /** 아이콘만 있는 버튼의 이름(화면 읽기용) */
  label?: string;
  /** 켜고 끄는 버튼의 현재 상태 */
  pressed?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled), selected: on }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => [
        styles.btn,
        primary && styles.btnPrimary,
        on && styles.btnOn,
        disabled && { opacity: 0.4 },
        pressed && { transform: [{ scale: 0.97 }] },
        style,
      ]}
    >
      {typeof children === 'string' ? <Text style={[styles.btnText, primary && { color: brand.onAccent }]}>{children}</Text> : children}
    </Pressable>
  );
}

export function Switch({ on, label, disabled, onToggle }: { on: boolean; label: string; disabled?: boolean; onToggle: () => void }) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: on, disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onToggle}
      hitSlop={8}
      style={[styles.switch, on && styles.switchOn, disabled && { opacity: 0.4 }]}
    >
      <View style={[styles.knob, on && { transform: [{ translateX: 18 }] }]} />
    </Pressable>
  );
}

/** 끄는 동안에는 화면 값만, 손을 떼면 한 번만 기기에 보낸다. */
/** 끄는 동안 옆 숫자가 같이 바뀌고, 손을 떼면 한 번만 보낸다. 보낸 값이 돌아올 때까지 끌던 값을 보여 준다. */
export function Slider({ value, label, disabled, onCommit }: { value: number; label: string; disabled?: boolean; onCommit: (v: number) => Promise<void> }) {
  const [drag, setDrag] = useState<number | null>(null);
  return (
    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      {/* 네이티브 슬라이더는 끄는 중에 value를 바꾸면 떨린다 → value는 기기 값만 주고, 끄는 값은 숫자에만 쓴다. */}
      <RNSlider
        accessibilityLabel={label}
        style={{ flex: 1, height: 36 }}
        value={value}
        minimumValue={0}
        maximumValue={100}
        step={1}
        disabled={disabled}
        minimumTrackTintColor={brand.accent}
        maximumTrackTintColor="rgba(255,255,255,0.18)"
        thumbTintColor="#FFFFFF"
        onValueChange={(v) => setDrag(Math.round(v))}
        onSlidingComplete={(v) => {
          const next = Math.round(v);
          setDrag(next);
          void onCommit(next).finally(() => setDrag(null));
        }}
      />
      <Text style={[styles.meta, { width: 40, textAlign: 'right', fontVariant: ['tabular-nums'] }]}>{drag ?? value}%</Text>
    </View>
  );
}

export function Row({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.row, style]}>{children}</View>;
}

export const styles = StyleSheet.create({
  glass: { borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth, borderColor: c.line, borderTopColor: c.lineTop },
  card: { padding: 14, marginBottom: 12 },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, gap: 8 },
  cardTitle: { color: c.text, fontSize: 14, fontWeight: '600' },
  h1: { color: c.text, fontSize: 24, fontWeight: '700', letterSpacing: -0.4 },
  body: { color: c.text, fontSize: 15 },
  sub: { color: c.text2, fontSize: 13, lineHeight: 19 },
  meta: { color: c.text3, fontSize: 12 },
  hint: { color: c.text2, fontSize: 13, lineHeight: 19, marginVertical: 6 },
  error: { color: tone.err, fontSize: 13, marginVertical: 6 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  statusText: { color: c.text2, fontSize: 12.5, fontWeight: '500' },
  reason: { color: c.text3, fontSize: 12, marginTop: 2 },
  btn: {
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: radius.ctrl,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 6,
    backgroundColor: c.fillStrong,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.line,
  },
  btnPrimary: { backgroundColor: brand.accent, borderColor: brand.accentDeep },
  btnOn: { backgroundColor: 'rgba(245,158,11,0.18)', borderColor: 'rgba(245,158,11,0.5)' },
  btnText: { color: c.text, fontSize: 14, fontWeight: '600' },
  switch: { width: 46, height: 28, borderRadius: 14, padding: 3, backgroundColor: 'rgba(255,255,255,0.18)' },
  switchOn: { backgroundColor: brand.accent },
  knob: { width: 22, height: 22, borderRadius: 11, backgroundColor: '#FFFFFF' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 48, paddingVertical: 6 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: c.line },
  swatch: { width: 12, height: 12, borderRadius: 6, borderWidth: 1, borderColor: 'rgba(255,255,255,0.4)' },
});
