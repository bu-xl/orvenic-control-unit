/**
 * 앱을 열 때 한 번 지나가는 오버레이.
 *   인트로(약 2.4초): 로고의 네 키가 놓이고 → 왼쪽 위 키가 눌리며 앰버 빛이 켜지고 → 나머지 키(소리·조명·앱)가 차례로 켜진다.
 *   로그인: 로고가 위로 올라가 머리가 되고, 인트로의 빛이 그대로 떠다니는 배경이 된다. 손가락을 대면 빛이 따라온다.
 *   나가기: 빛이 가운데로 모였다가 걷히며 메인 화면이 드러난다.
 * 화면을 누르면 인트로를 건너뛴다. 동작 줄이기를 켜면 움직임 없이 나타나고 사라진다.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import Animated, {
  Easing,
  Keyframe,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, Path, RadialGradient, Stop } from 'react-native-svg';
import * as Haptics from 'expo-haptics';
import { AppWindow, Lightbulb, Mail, Volume2, type LucideIcon } from 'lucide-react-native';
import { t, type MessageKey } from '@orvenic/core';
import type { Locale } from '@orvenic/protocol';
import { brand } from '@orvenic/ui-tokens';
import type { MobileBackend } from './types';
import { c } from './ui';

const OUT = Easing.bezier(0.23, 1, 0.32, 1);
const IN_OUT = Easing.bezier(0.77, 0, 0.175, 1);
const DRIFT = Easing.inOut(Easing.sin);

const AMBER = 'rgb(255,178,62)';
const WARM = 'rgb(255,214,168)';
const COOL = 'rgb(128,172,255)';
const KEY = '#F3F5F9';
const KEY_SIZE = 54;
const KEY_GAP = 10;

/** 키가 켜지는 순간(ms). 빛 번짐도 같은 순간에 맞춘다. */
const PRESS_AT = 560;
const LIT_AT = [PRESS_AT, 1250, 1320, 1370] as const;
const PLACE_AT = [0, 70, 120, 150] as const;
const SPLASH_MS = 2300;
const WELCOMED = 'welcomed';

const haptic = (kind: 'light' | 'success') => {
  if (Platform.OS === 'web') return;
  const run = kind === 'light' ? Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light) : Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  // 진동을 끈 기기에서는 실패해도 화면 피드백이 그대로 있다.
  run.catch(() => undefined);
};

/** 들어올 때: 불투명도 + 살짝 떠오르기. 동작 줄이기에서는 움직임 없이 바로 나타난다. */
const rise = (delay: number, distance: number) =>
  new Keyframe({
    0: { opacity: 0, transform: [{ translateY: distance }] },
    100: { opacity: 1, transform: [{ translateY: 0 }], easing: OUT },
  })
    .duration(480)
    .delay(delay)
    .reduceMotion(ReduceMotion.System);

/** 같은 자리에서 단계가 바뀔 때: 앞으로 가면 오른쪽에서 들어오고 왼쪽으로 나간다. 뒤로 가면 반대. */
const slideIn = (dir: 1 | -1) =>
  new Keyframe({ 0: { opacity: 0, transform: [{ translateX: 24 * dir }] }, 100: { opacity: 1, transform: [{ translateX: 0 }], easing: OUT } })
    .duration(260)
    .reduceMotion(ReduceMotion.System);
const slideOut = (dir: 1 | -1) =>
  new Keyframe({ 0: { opacity: 1, transform: [{ translateX: 0 }] }, 100: { opacity: 0, transform: [{ translateX: -24 * dir }], easing: OUT } })
    .duration(180)
    .reduceMotion(ReduceMotion.System);

/** 정적인 원형 빛. 움직임은 바깥 Animated.View의 transform·opacity로만 준다(매 프레임 SVG를 다시 그리지 않는다). */
function Glow({ size, rgb, alpha = 1 }: { size: number; rgb: string; alpha?: number }) {
  const id = `g${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  return (
    <Svg width={size} height={size}>
      <Defs>
        <RadialGradient id={id} cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor={rgb} stopOpacity={alpha} />
          <Stop offset="0.45" stopColor={rgb} stopOpacity={alpha * 0.38} />
          <Stop offset="1" stopColor={rgb} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Circle cx={size / 2} cy={size / 2} r={size / 2} fill={`url(#${id})`} />
    </Svg>
  );
}

interface Light {
  x: SharedValue<number>;
  y: SharedValue<number>;
  s: SharedValue<number>;
  o: SharedValue<number>;
}
function useLight(s0: number): Light {
  return { x: useSharedValue(0), y: useSharedValue(0), s: useSharedValue(s0), o: useSharedValue(0) };
}

/** 떠다니는 빛 하나. 손가락 쪽의 반대로 아주 조금 밀려 깊이감을 준다. */
function FieldLight({ light, cx, cy, size, rgb, lampX, lampY, depth }: { light: Light; cx: number; cy: number; size: number; rgb: string; lampX: SharedValue<number>; lampY: SharedValue<number>; depth: number }) {
  const { width, height } = useWindowDimensions();
  const style = useAnimatedStyle(() => ({
    opacity: light.o.get(),
    transform: [
      { translateX: light.x.get() - (lampX.get() - width / 2) * depth },
      { translateY: light.y.get() - (lampY.get() - height / 2) * depth },
      { scale: light.s.get() },
    ],
  }));
  return (
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: cx - size / 2, top: cy - size / 2, width: size, height: size }, style]}>
      <Glow size={size} rgb={rgb} />
    </Animated.View>
  );
}

function LogoKey({ index, icon: Ico, tint }: { index: 0 | 1 | 2 | 3; icon?: LucideIcon; tint: string }) {
  const reduced = useReducedMotion();
  const o = useSharedValue(reduced ? 1 : 0);
  const s = useSharedValue(reduced ? 1 : 0.9);
  const lit = useSharedValue(0);
  useEffect(() => {
    if (!reduced) {
      // 네 키가 놓이는 간격은 점점 줄어든다(0·70·120·150ms). 같은 간격이면 기계처럼 보인다.
      const placeAt = PLACE_AT[index];
      o.set(withDelay(placeAt, withTiming(1, { duration: 420, easing: OUT })));
      const settle = withDelay(placeAt, withTiming(1, { duration: 420, easing: OUT }));
      // 왼쪽 위 키만 눌린다: 110ms 눌림 → 320ms 복귀. 빛은 눌린 바닥(PRESS_AT)에서 켜진다.
      s.set(index === 0 ? withSequence(settle, withDelay(PRESS_AT - 110 - 420, withTiming(0.88, { duration: 110, easing: OUT })), withTiming(1, { duration: 320, easing: OUT })) : settle);
    }
    lit.set(withDelay(reduced ? 0 : LIT_AT[index], withTiming(1, { duration: index === 0 ? 160 : 380, easing: OUT })));
  }, [index, lit, o, reduced, s]);
  const keyStyle = useAnimatedStyle(() => ({ opacity: o.get(), transform: [{ scale: s.get() }] }));
  const litStyle = useAnimatedStyle(() => ({ opacity: lit.get() }));
  return (
    <Animated.View style={[st.key, keyStyle]}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: tint }, litStyle]} />
      {Ico && (
        <Animated.View style={litStyle}>
          <Ico size={22} color="#0B0E14" strokeWidth={2} />
        </Animated.View>
      )}
    </Animated.View>
  );
}

function AppleMark() {
  return (
    <Svg width={16} height={19} viewBox="0 0 814 1000">
      <Path
        fill="#000"
        d="M788.1 340.9c-5.8 4.5-108.2 62.2-108.2 190.5 0 148.4 130.3 200.9 134.2 202.2-.6 3.2-20.7 71.9-68.7 141.9-42.8 61.6-87.5 123.1-155.5 123.1s-85.5-39.5-164-39.5c-76.5 0-103.7 40.8-165.9 40.8s-105.6-57-155.5-127C46.7 790.7 0 663 0 541.8c0-194.4 126.4-297.5 250.8-297.5 66.1 0 121.2 43.4 162.7 43.4 39.5 0 101.1-46 176.3-46 28.5 0 130.9 2.6 198.3 99.2zm-234-181.5c31.1-36.9 53.1-88.1 53.1-139.3 0-7.1-.6-14.3-1.9-20.1-50.6 1.9-110.8 33.7-147.1 75.8-28.5 32.4-55.1 83.6-55.1 135.5 0 7.8 1.3 15.6 1.9 18.1 3.2.6 8.4 1.3 13.6 1.3 45.4 0 102.5-30.4 135.5-71.3z"
      />
    </Svg>
  );
}

/** Google 브랜드 가이드의 G 로고 */
function GoogleMark() {
  return (
    <Svg width={18} height={18} viewBox="0 0 48 48">
      <Path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <Path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <Path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <Path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </Svg>
  );
}

/** 누르는 순간 0.97로 줄고(120ms) 떼면 돌아온다. 실행은 손을 뗄 때. */
function PressButton({ onPress, children, light, disabled, label }: { onPress: () => void; children: ReactNode; light?: boolean; disabled?: boolean; label: string }) {
  const [down, setDown] = useState(false);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress} onPressIn={() => setDown(true)} onPressOut={() => setDown(false)}>
      <Animated.View
        style={[
          st.button,
          light ? st.buttonLight : st.buttonDark,
          disabled && { opacity: 0.5 },
          { transform: [{ scale: down ? 0.97 : 1 }], transitionProperty: 'transform', transitionDuration: 120, transitionTimingFunction: 'ease-out' },
        ]}
      >
        {children}
      </Animated.View>
    </Pressable>
  );
}

type Step = 'choose' | 'email' | 'code';
type Tr = (key: MessageKey, params?: Record<string, string>) => string;

function LoginPanel({ tr, backend, onSignedIn, onSkip }: { tr: Tr; backend: MobileBackend; onSignedIn: () => void; onSkip: () => void }) {
  const [step, setStep] = useState<Step>('choose');
  const [dir, setDir] = useState<1 | -1>(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const address = email.trim();

  const go = (next: Step, d: 1 | -1) => {
    setDir(d);
    setError(null);
    setStep(next);
  };
  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      setError(msg === 'email_unavailable' ? 'login.emailUnavailable' : msg === 'bad_code' ? 'login.badCode' : 'login.failed');
    } finally {
      setBusy(false);
    }
  };
  const social = (provider: 'apple' | 'google') =>
    run(async () => {
      await backend.account.signIn(provider);
      onSignedIn();
    });
  const sendCode = () =>
    run(async () => {
      await backend.account.emailStart(address);
      go('code', 1);
    });
  const verify = (value: string) =>
    run(async () => {
      await backend.account.emailVerify(address, value);
      onSignedIn();
    });
  const validEmail = /^\S+@\S+\.\S+$/.test(address);

  return (
    <View style={st.panel}>
      <Animated.Text entering={rise(150, 12)} style={st.title}>
        {tr('login.title')}
      </Animated.Text>
      <Animated.Text entering={rise(210, 8)} style={st.subtitle}>
        {tr('login.subtitle')}
      </Animated.Text>
      <View style={st.stepArea}>
        {step === 'choose' && (
          <Animated.View key="choose" exiting={slideOut(dir)} style={st.stack}>
            <Animated.View entering={rise(260, 8)}>
              <PressButton light label={tr('login.apple')} disabled={busy} onPress={() => void social('apple')}>
                <AppleMark />
                <Text style={[st.buttonText, { color: '#000' }]}>{tr('login.apple')}</Text>
              </PressButton>
            </Animated.View>
            <Animated.View entering={rise(300, 6)}>
              <PressButton label={tr('login.google')} disabled={busy} onPress={() => void social('google')}>
                <GoogleMark />
                <Text style={st.buttonText}>{tr('login.google')}</Text>
              </PressButton>
            </Animated.View>
            <Animated.View entering={rise(330, 6)}>
              <PressButton label={tr('login.email')} disabled={busy} onPress={() => go('email', 1)}>
                <Mail size={18} color={c.text} strokeWidth={1.8} />
                <Text style={st.buttonText}>{tr('login.email')}</Text>
              </PressButton>
            </Animated.View>
          </Animated.View>
        )}
        {step === 'email' && (
          <Animated.View key="email" entering={slideIn(dir)} exiting={slideOut(dir)} style={st.stack}>
            <TextInput
              style={st.input}
              value={email}
              onChangeText={setEmail}
              placeholder={tr('login.emailLabel')}
              placeholderTextColor={c.text3}
              accessibilityLabel={tr('login.emailLabel')}
              keyboardType="email-address"
              textContentType="emailAddress"
              autoComplete="email"
              autoCapitalize="none"
              autoFocus
              onSubmitEditing={() => validEmail && void sendCode()}
            />
            <PressButton light label={tr('login.sendCode')} disabled={busy || !validEmail} onPress={() => void sendCode()}>
              <Text style={[st.buttonText, { color: '#000' }]}>{tr('login.sendCode')}</Text>
            </PressButton>
            <Pressable accessibilityRole="button" onPress={() => go('choose', -1)} style={st.textButton}>
              <Text style={st.textButtonLabel}>{tr('login.back')}</Text>
            </Pressable>
          </Animated.View>
        )}
        {step === 'code' && (
          <Animated.View key="code" entering={slideIn(dir)} exiting={slideOut(dir)} style={st.stack}>
            <Text style={st.subtitle}>{tr('login.codeLabel', { email: address })}</Text>
            <TextInput
              style={[st.input, st.code]}
              value={code}
              onChangeText={(v) => {
                const digits = v.replace(/\D/g, '').slice(0, 6);
                setCode(digits);
                // 6자리를 다 채우면 확인 버튼 없이 바로 확인한다.
                if (digits.length === 6) void verify(digits);
              }}
              accessibilityLabel={tr('login.codeLabel', { email: address })}
              keyboardType="number-pad"
              textContentType="oneTimeCode"
              autoComplete="one-time-code"
              autoFocus
              maxLength={6}
            />
            <Pressable accessibilityRole="button" onPress={() => go('email', -1)} style={st.textButton}>
              <Text style={st.textButtonLabel}>{tr('login.back')}</Text>
            </Pressable>
          </Animated.View>
        )}
      </View>
      {error && (
        <Text style={st.error} accessibilityLiveRegion="polite">
          {tr(error)}
        </Text>
      )}
      <Animated.View entering={rise(360, 0)} style={st.skip}>
        <Pressable accessibilityRole="button" onPress={onSkip} style={st.textButton}>
          <Text style={st.textButtonLabel}>{tr('login.skip')}</Text>
        </Pressable>
        <Text style={st.hint}>{tr('login.skipHint')}</Text>
      </Animated.View>
    </View>
  );
}

/**
 * @param backend 준비되기 전엔 null. 인트로는 기다리는 동안 마지막 장면에 머문다.
 * @param failed  뒷단을 못 만들었으면 오류 화면이 보이도록 곧장 걷힌다.
 * @param onLeave 걷히기 시작할 때(메인 화면을 이때 그리기 시작한다)
 * @param onDone  다 걷혔을 때(오버레이를 뗀다)
 */
export function Intro({ locale, backend, failed, onLeave, onDone }: { locale: Locale; backend: MobileBackend | null; failed: boolean; onLeave: () => void; onDone: () => void }) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const tr: Tr = (key, params) => t(locale, key, params);
  const [phase, setPhase] = useState<'splash' | 'login' | 'leaving'>('splash');
  const [splashOver, setSplashOver] = useState(false);
  const [needsLogin, setNeedsLogin] = useState<boolean | null>(null);
  const leaving = useRef(false);

  const long = Math.max(width, height);
  const logoY = height * 0.42;
  const headY = insets.top + height * 0.14;
  // 왼쪽 위 키의 중심. 빛은 여기서 켜진다.
  const keyX = width / 2 - (KEY_SIZE + KEY_GAP) / 2;
  const keyY = logoY - KEY_SIZE / 2 - KEY_GAP / 2 - 40;
  const coolAt = { x: width * 0.86, y: height * 0.7 };
  const warmAt = { x: width * 0.14, y: height * 0.86 };

  const amber = useLight(0.22);
  const cool = useLight(0.6);
  const warm = useLight(0.6);
  const lampO = useSharedValue(0);
  const lampX = useSharedValue(width / 2);
  const lampY = useSharedValue(height / 2);
  // 손가락 속도(px/s). 움직이는 방향으로 빛이 늘어나고 기운다.
  const lampVX = useSharedValue(0);
  const lampVY = useSharedValue(0);
  const blockY = useSharedValue(0);
  const blockS = useSharedValue(1);
  const words = useSharedValue(reduced ? 1 : 0);
  const tagline = useSharedValue(reduced ? 1 : 0);
  const content = useSharedValue(1);
  const veil = useSharedValue(1);

  // ── 인트로 ──
  useEffect(() => {
    const at = (ms: number) => (reduced ? 0 : ms);
    amber.o.set(withDelay(at(PRESS_AT), withTiming(0.9, { duration: 700, easing: OUT })));
    amber.s.set(withDelay(at(PRESS_AT), withTiming(1, { duration: 900, easing: OUT })));
    // 소리·조명 키가 켜지는 순간 그 색의 빛도 같이 켜진다.
    cool.o.set(withDelay(at(LIT_AT[1]), withTiming(0.55, { duration: 800, easing: OUT })));
    cool.s.set(withDelay(at(LIT_AT[1]), withTiming(1, { duration: 900, easing: OUT })));
    warm.o.set(withDelay(at(LIT_AT[2]), withTiming(0.5, { duration: 800, easing: OUT })));
    warm.s.set(withDelay(at(LIT_AT[2]), withTiming(1, { duration: 900, easing: OUT })));
    if (!reduced) {
      words.set(withDelay(700, withTiming(1, { duration: 450, easing: OUT })));
      tagline.set(withDelay(820, withTiming(1, { duration: 450, easing: OUT })));
    }
    const press = setTimeout(() => haptic('light'), at(PRESS_AT));
    const end = setTimeout(() => setSplashOver(true), reduced ? 900 : SPLASH_MS);
    return () => {
      clearTimeout(press);
      clearTimeout(end);
    };
    // 처음 한 번만 재생한다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 로그인 화면은 로그인한 적도, '로그인 없이 시작'을 누른 적도 없을 때만 보인다.
  useEffect(() => {
    if (failed) return setNeedsLogin(false);
    if (!backend) return;
    void Promise.all([backend.account.current(), backend.storage.get(WELCOMED)]).then(
      ([account, welcomed]) => setNeedsLogin(!account && welcomed !== '1'),
      () => setNeedsLogin(true),
    );
  }, [backend, failed]);

  const leave = () => {
    if (leaving.current) return;
    leaving.current = true;
    setPhase('leaving');
    onLeave();
    // 글자가 먼저 빠지고(180ms), 빛이 화면 가운데로 모였다가(520ms) 걷힌다(420ms).
    content.set(withTiming(0, { duration: 180, easing: OUT }));
    const ms = reduced ? 0 : 520;
    const gather = (l: Light, at: { x: number; y: number }) => {
      l.x.set(withTiming(width / 2 - at.x, { duration: ms, easing: IN_OUT }));
      l.y.set(withTiming(height * 0.45 - at.y, { duration: ms, easing: IN_OUT }));
      l.s.set(withTiming(1.5, { duration: ms, easing: IN_OUT }));
    };
    gather(amber, { x: keyX, y: keyY });
    gather(cool, coolAt);
    gather(warm, warmAt);
    lampO.set(withTiming(0, { duration: 200 }));
    veil.set(
      withDelay(
        reduced ? 0 : 380,
        withTiming(0, { duration: 420, easing: OUT }, (done) => {
          if (done) scheduleOnRN(onDone);
        }),
      ),
    );
  };

  const toLogin = () => {
    setPhase('login');
    // 로고는 그대로 위로 올라가 로그인 화면의 머리가 된다(같은 물체라 사라졌다 다시 나타나지 않는다).
    blockY.set(withTiming(headY - logoY, { duration: reduced ? 0 : 600, easing: IN_OUT }));
    blockS.set(withTiming(0.62, { duration: reduced ? 0 : 600, easing: IN_OUT }));
    tagline.set(withTiming(0, { duration: 200, easing: OUT }));
    if (reduced) return;
    // 인트로의 빛이 그대로 떠다니기 시작한다. 주기를 서로 다르게 해 반복이 보이지 않게 한다.
    const drift = (l: Light, dx: number, dy: number, period: number) => {
      l.x.set(withRepeat(withTiming(dx, { duration: period, easing: DRIFT }), -1, true));
      l.y.set(withRepeat(withTiming(dy, { duration: period * 1.27, easing: DRIFT }), -1, true));
    };
    drift(amber, width * 0.18, height * 0.1, 9000);
    drift(cool, -width * 0.14, -height * 0.1, 11000);
    drift(warm, width * 0.16, -height * 0.07, 13000);
  };

  useEffect(() => {
    if (phase !== 'splash' || !splashOver || needsLogin === null) return;
    if (needsLogin) toLogin();
    else leave();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [splashOver, needsLogin, phase]);

  const skipSplash = () => {
    if (phase !== 'splash' || splashOver) return;
    words.set(withTiming(1, { duration: 150 }));
    tagline.set(withTiming(1, { duration: 150 }));
    setSplashOver(true);
  };

  // 손가락을 대면 빛 하나가 따라온다(조명을 들고 움직이는 느낌). 스프링으로 살짝 늦게 따라와 무게가 느껴진다.
  const pan = usePanGesture({
    minDistance: 0,
    onBegin: (e) => {
      'worklet';
      lampX.set(withSpring(e.x, { duration: 180, dampingRatio: 0.85 }));
      lampY.set(withSpring(e.y, { duration: 180, dampingRatio: 0.85 }));
      lampO.set(withTiming(0.8, { duration: 180, easing: OUT }));
    },
    onUpdate: (e) => {
      'worklet';
      // 짧은 스프링(180ms)이라 손가락에 거의 붙어 오면서 무게만 살짝 남는다.
      lampX.set(withSpring(e.x, { duration: 180, dampingRatio: 0.85 }));
      lampY.set(withSpring(e.y, { duration: 180, dampingRatio: 0.85 }));
      lampVX.set(withTiming(e.velocityX, { duration: 90 }));
      lampVY.set(withTiming(e.velocityY, { duration: 90 }));
    },
    onFinalize: () => {
      'worklet';
      lampVX.set(withSpring(0, { duration: 400, dampingRatio: 1 }));
      lampVY.set(withSpring(0, { duration: 400, dampingRatio: 1 }));
      lampO.set(withTiming(0.32, { duration: 600, easing: OUT }));
    },
  });

  const lampSize = long * 0.7;
  const blockStyle = useAnimatedStyle(() => ({ opacity: content.get(), transform: [{ translateY: blockY.get() }, { scale: blockS.get() }] }));
  const wordsStyle = useAnimatedStyle(() => ({ opacity: words.get(), transform: [{ translateY: (1 - words.get()) * 8 }] }));
  const taglineStyle = useAnimatedStyle(() => ({ opacity: tagline.get(), transform: [{ translateY: (1 - tagline.get()) * 6 }] }));
  const contentStyle = useAnimatedStyle(() => ({ opacity: content.get() }));
  const veilStyle = useAnimatedStyle(() => ({ opacity: veil.get() }));
  const lampStyle = useAnimatedStyle(() => {
    const vx = lampVX.get();
    const vy = lampVY.get();
    const stretch = Math.min(Math.hypot(vx, vy) / 2400, 0.45);
    return {
      opacity: lampO.get(),
      transform: [{ translateX: lampX.get() - lampSize / 2 }, { translateY: lampY.get() - lampSize / 2 }, { rotate: `${Math.atan2(vy, vx)}rad` }, { scaleX: 1 + stretch }, { scaleY: 1 - stretch * 0.4 }],
    };
  });

  const field = (
    <View style={StyleSheet.absoluteFill}>
      <FieldLight light={warm} cx={warmAt.x} cy={warmAt.y} size={long * 1.05} rgb={WARM} lampX={lampX} lampY={lampY} depth={0.05} />
      <FieldLight light={cool} cx={coolAt.x} cy={coolAt.y} size={long * 1.1} rgb={COOL} lampX={lampX} lampY={lampY} depth={0.07} />
      <FieldLight light={amber} cx={keyX} cy={keyY} size={long * 1.15} rgb={AMBER} lampX={lampX} lampY={lampY} depth={0.04} />
      <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, width: lampSize, height: lampSize }, lampStyle]}>
        <Glow size={lampSize} rgb={AMBER} alpha={0.9} />
      </Animated.View>
    </View>
  );

  return (
    <Animated.View style={[StyleSheet.absoluteFill, st.root, veilStyle]} pointerEvents={phase === 'leaving' ? 'none' : 'auto'}>
      {phase === 'login' ? <GestureDetector gesture={pan}>{field}</GestureDetector> : field}

      {phase === 'splash' && <Pressable style={StyleSheet.absoluteFill} onPress={skipSplash} accessibilityLabel={tr('intro.skip')} accessibilityRole="button" />}

      <Animated.View pointerEvents="none" style={[st.block, { top: logoY - 40 - KEY_SIZE - KEY_GAP / 2 }, blockStyle]}>
        <View style={st.keys}>
          <LogoKey index={0} tint={brand.accent} />
          <LogoKey index={1} tint="#DCE7FF" icon={Volume2} />
          <LogoKey index={2} tint="#FFEBD6" icon={Lightbulb} />
          <LogoKey index={3} tint="#FFF1D6" icon={AppWindow} />
        </View>
        <Animated.View style={[st.words, wordsStyle]}>
          <Text style={st.brand}>ORVENIC</Text>
          <Text style={st.product}>Control Unit</Text>
        </Animated.View>
        <Animated.Text style={[st.tagline, taglineStyle]}>{tr('intro.tagline')}</Animated.Text>
      </Animated.View>

      {phase !== 'splash' && backend && (
        <Animated.View style={[st.login, { paddingBottom: insets.bottom + 20 }, contentStyle]} pointerEvents="box-none">
          <LoginPanel tr={tr} backend={backend} onSignedIn={() => (haptic('success'), leave())} onSkip={() => (void backend.storage.set(WELCOMED, '1'), leave())} />
        </Animated.View>
      )}
    </Animated.View>
  );
}

const st = StyleSheet.create({
  root: { backgroundColor: brand.bg, overflow: 'hidden' },
  block: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  keys: { width: KEY_SIZE * 2 + KEY_GAP, flexDirection: 'row', flexWrap: 'wrap', gap: KEY_GAP },
  key: { width: KEY_SIZE, height: KEY_SIZE, borderRadius: 15, backgroundColor: KEY, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  words: { alignItems: 'center', marginTop: 26 },
  brand: { color: c.text2, fontSize: 12, fontWeight: '600', letterSpacing: 3.2 },
  product: { color: c.text, fontSize: 30, fontWeight: '700', letterSpacing: -0.6, marginTop: 4 },
  tagline: { color: c.text2, fontSize: 15, marginTop: 10 },
  login: { position: 'absolute', left: 0, right: 0, bottom: 0, alignItems: 'center', paddingHorizontal: 24 },
  panel: { width: '100%', maxWidth: 420 },
  title: { color: c.text, fontSize: 28, fontWeight: '700', letterSpacing: -0.5 },
  subtitle: { color: c.text2, fontSize: 15, lineHeight: 21, marginTop: 8 },
  stepArea: { marginTop: 24, minHeight: 176 },
  stack: { gap: 10 },
  button: { height: 52, borderRadius: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  buttonLight: { backgroundColor: '#FFFFFF' },
  buttonDark: { backgroundColor: 'rgba(22,25,33,0.72)', borderWidth: StyleSheet.hairlineWidth, borderColor: c.lineTop },
  buttonText: { color: c.text, fontSize: 16, fontWeight: '600' },
  input: { height: 52, borderRadius: 14, paddingHorizontal: 16, color: c.text, fontSize: 16, backgroundColor: 'rgba(22,25,33,0.72)', borderWidth: StyleSheet.hairlineWidth, borderColor: c.lineTop },
  code: { fontSize: 24, letterSpacing: 10, textAlign: 'center', fontVariant: ['tabular-nums'] },
  textButton: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  textButtonLabel: { color: c.text, fontSize: 15, fontWeight: '600' },
  skip: { alignItems: 'center', marginTop: 8 },
  hint: { color: c.text3, fontSize: 13 },
  error: { color: '#EE7B6E', fontSize: 14, marginTop: 10 },
});
