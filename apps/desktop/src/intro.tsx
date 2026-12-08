/**
 * PC 프로그램을 열 때 한 번 지나가는 오버레이. 모바일(apps/mobile/src/intro.tsx)과 같은 순서·같은 타이밍이다.
 *   인트로 → (처음 실행이면) 로그인 → 빛이 모였다가 걷히며 메인 창이 드러난다.
 * 움직임은 CSS 애니메이션과 CSS 변수만 쓴다. 포인터를 따라오는 빛도 React를 다시 그리지 않는다.
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { AppWindow, Lightbulb, Mail, Volume2 } from 'lucide-react';
import { t, type MessageKey } from '@orvenic/core';
import type { Locale } from '@orvenic/protocol';

const SPLASH_MS = 2300;
const LEAVE_MS = 820;
const WELCOMED = 'orvenic.welcomed';
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function AppleMark() {
  return (
    <svg width="15" height="18" viewBox="0 0 814 1000" aria-hidden="true">
      <path
        fill="currentColor"
        d="M788.1 340.9c-5.8 4.5-108.2 62.2-108.2 190.5 0 148.4 130.3 200.9 134.2 202.2-.6 3.2-20.7 71.9-68.7 141.9-42.8 61.6-87.5 123.1-155.5 123.1s-85.5-39.5-164-39.5c-76.5 0-103.7 40.8-165.9 40.8s-105.6-57-155.5-127C46.7 790.7 0 663 0 541.8c0-194.4 126.4-297.5 250.8-297.5 66.1 0 121.2 43.4 162.7 43.4 39.5 0 101.1-46 176.3-46 28.5 0 130.9 2.6 198.3 99.2zm-234-181.5c31.1-36.9 53.1-88.1 53.1-139.3 0-7.1-.6-14.3-1.9-20.1-50.6 1.9-110.8 33.7-147.1 75.8-28.5 32.4-55.1 83.6-55.1 135.5 0 7.8 1.3 15.6 1.9 18.1 3.2.6 8.4 1.3 13.6 1.3 45.4 0 102.5-30.4 135.5-71.3z"
      />
    </svg>
  );
}

/** Google 브랜드 가이드의 G 로고 */
function GoogleMark() {
  return (
    <svg width="17" height="17" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

type Phase = 'splash' | 'login' | 'leaving';

/**
 * @param demo 브라우저 미리보기. 로그인 버튼이 실제 계정 없이 통과한다.
 * PC 프로그램에는 로그인 서버 연결이 없다(폰이 대신 로그인해 이 PC를 연결한다, 기획서 3절) → 버튼은 그 안내를 띄운다.
 */
export function Intro({ locale, demo, onLeave, onDone }: { locale: Locale; demo: boolean; onLeave: () => void; onDone: () => void }) {
  const tr = (key: MessageKey) => t(locale, key);
  const [phase, setPhase] = useState<Phase>('splash');
  const [step, setStep] = useState<'choose' | 'email'>('choose');
  const [note, setNote] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const done = useRef(false);

  const leave = () => {
    if (done.current) return;
    done.current = true;
    setPhase('leaving');
    onLeave();
    window.setTimeout(onDone, reducedMotion() ? 200 : LEAVE_MS);
  };

  useEffect(() => {
    const needsLogin = localStorage.getItem(WELCOMED) !== '1';
    const timer = window.setTimeout(() => (needsLogin ? setPhase('login') : leave()), reducedMotion() ? 700 : SPLASH_MS);
    return () => window.clearTimeout(timer);
    // 처음 한 번만 재생한다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const skipSplash = () => {
    if (phase !== 'splash') return;
    if (localStorage.getItem(WELCOMED) === '1') leave();
    else setPhase('login');
  };

  // 포인터를 따라오는 빛. 스프링(강성 520, 감쇠비 0.82)으로 따라오고, 움직이는 방향으로 늘어나며 기운다.
  // 매 프레임 transform만 바꾼다(React를 다시 그리지 않고, 레이아웃도 다시 계산하지 않는다). 멈추면 루프도 멈춘다.
  const lamp = useRef<HTMLSpanElement>(null);
  const field = useRef<HTMLDivElement>(null);
  const motion = useRef({ tx: 0, ty: 0, x: 0, y: 0, vx: 0, vy: 0, raf: 0, last: 0, w: 1, h: 1 });
  useEffect(() => {
    if (phase !== 'login' || !root.current) return;
    const m = motion.current;
    const r = root.current.getBoundingClientRect();
    Object.assign(m, { w: r.width, h: r.height, x: r.width / 2, y: r.height / 2, tx: r.width / 2, ty: r.height / 2 });
    return () => cancelAnimationFrame(m.raf);
  }, [phase]);
  const tick = (now: number) => {
    const m = motion.current;
    const dt = Math.min(0.032, (now - m.last) / 1000 || 0.016);
    m.last = now;
    const k = 520;
    const c = 2 * Math.sqrt(k) * 0.82;
    m.vx += (k * (m.tx - m.x) - c * m.vx) * dt;
    m.vy += (k * (m.ty - m.y) - c * m.vy) * dt;
    m.x += m.vx * dt;
    m.y += m.vy * dt;
    const speed = Math.hypot(m.vx, m.vy);
    const stretch = Math.min(speed / 2400, 0.45);
    const angle = Math.atan2(m.vy, m.vx);
    if (lamp.current) {
      lamp.current.style.transform = `translate3d(${m.x.toFixed(1)}px, ${m.y.toFixed(1)}px, 0) rotate(${angle.toFixed(3)}rad) scale(${(1 + stretch).toFixed(3)}, ${(1 - stretch * 0.4).toFixed(3)})`;
    }
    if (field.current) {
      const px = (m.x / m.w - 0.5) * -36;
      const py = (m.y / m.h - 0.5) * -36;
      field.current.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0)`;
    }
    const settled = speed < 2 && Math.hypot(m.tx - m.x, m.ty - m.y) < 0.5;
    m.raf = settled ? 0 : requestAnimationFrame(tick);
  };
  const follow = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = root.current;
    if (!el || phase !== 'login' || reducedMotion()) return;
    const r = el.getBoundingClientRect();
    const m = motion.current;
    m.tx = e.clientX - r.left;
    m.ty = e.clientY - r.top;
    if (!m.raf) {
      m.last = performance.now();
      m.raf = requestAnimationFrame(tick);
    }
  };

  const signIn = () => {
    if (!demo) return setNote('login.desktopViaPhone');
    setBusy(true);
    window.setTimeout(() => {
      localStorage.setItem(WELCOMED, '1');
      leave();
    }, 500);
  };
  const skip = () => {
    localStorage.setItem(WELCOMED, '1');
    leave();
  };

  return (
    <div
      ref={root}
      className="intro"
      data-phase={phase}
      onPointerMove={follow}
      onClick={phase === 'splash' ? skipSplash : undefined}
    >
      <div ref={field} className="intro-field" aria-hidden="true">
        <span className="glow warm" />
        <span className="glow cool" />
        <span className="glow amber" />
      </div>
      <span ref={lamp} className="glow lamp" aria-hidden="true" />

      <div className="intro-block">
        <div className="intro-keys" aria-hidden="true">
          <span className="ik k0" />
          <span className="ik k1">
            <Volume2 size={20} strokeWidth={2} />
          </span>
          <span className="ik k2">
            <Lightbulb size={20} strokeWidth={2} />
          </span>
          <span className="ik k3">
            <AppWindow size={20} strokeWidth={2} />
          </span>
        </div>
        <div className="intro-words">
          <span className="intro-brand">ORVENIC</span>
          <span className="intro-product">Control Unit</span>
        </div>
        <p className="intro-tagline">{tr('intro.tagline')}</p>
      </div>

      {phase !== 'splash' && (
        <section className="intro-login" aria-label={tr('login.title')}>
          <h1 className="il-title">{tr('login.title')}</h1>
          <p className="il-sub">{tr('login.subtitle')}</p>
          <div className="il-steps">
            {step === 'choose' ? (
              <div className="il-stack" key="choose">
                <button type="button" className="il-btn light" disabled={busy} onClick={signIn}>
                  <AppleMark />
                  {tr('login.apple')}
                </button>
                <button type="button" className="il-btn" disabled={busy} onClick={signIn}>
                  <GoogleMark />
                  {tr('login.google')}
                </button>
                <button type="button" className="il-btn" disabled={busy} onClick={() => (setNote(null), setStep('email'))}>
                  <Mail size={17} strokeWidth={1.8} />
                  {tr('login.email')}
                </button>
              </div>
            ) : (
              <form className="il-stack il-enter" key="email" onSubmit={(e) => (e.preventDefault(), signIn())}>
                <input className="il-input" type="email" required autoFocus autoComplete="email" placeholder={tr('login.emailLabel')} aria-label={tr('login.emailLabel')} />
                <button type="submit" className="il-btn light" disabled={busy}>
                  {tr('login.sendCode')}
                </button>
                <button type="button" className="il-text" onClick={() => (setNote(null), setStep('choose'))}>
                  {tr('login.back')}
                </button>
              </form>
            )}
          </div>
          {note && (
            <p className="il-note" role="status">
              {tr(note)}
            </p>
          )}
          <div className="il-skip">
            <button type="button" className="il-text" onClick={skip}>
              {tr('login.skip')}
            </button>
            <span>{tr('login.skipHint')}</span>
          </div>
        </section>
      )}
    </div>
  );
}
