/** 창 틀: 메인 창(Windows·macOS 모양), 트레이 플라이아웃, 브라우저 미리보기 무대 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType } from 'react';
import { House, Lightbulb, QrCode, Settings, SlidersHorizontal, Volume2, type LucideIcon } from 'lucide-react';
import { reasonLabel, t, type App, type MessageKey } from '@orvenic/core';
import type { Backend, PhoneInfo } from './backend';
import { Ambient, Btn, formatValue, Icon, UiContext, useUi, type Ui } from './ui';
import { Connect, Dashboard, Flyout, Lights, SettingsView, ThisPc } from './views';
import { Intro } from './intro';

const TABS: readonly { id: string; label: MessageKey; icon: LucideIcon; view: ComponentType }[] = [
  { id: 'home', label: 'tab.home', icon: House, view: Dashboard },
  { id: 'pc', label: 'tab.thisPc', icon: Volume2, view: ThisPc },
  { id: 'lights', label: 'tab.lights', icon: Lightbulb, view: Lights },
  { id: 'connect', label: 'tab.connect', icon: QrCode, view: Connect },
  { id: 'settings', label: 'tab.settings', icon: Settings, view: SettingsView },
];

function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden>
      <i className="lit" />
      <i />
      <i />
      <i />
    </span>
  );
}

/** chrome=true는 브라우저 미리보기용 가짜 창틀. 실제 앱에서는 OS가 창틀을 그린다. */
function MainWindow({ chrome }: { chrome: boolean }) {
  const { state, backend, os, tr } = useUi();
  const [tabId, setTabId] = useState('home');
  const tab = TABS.find((x) => x.id === tabId) ?? TABS[0]!;
  const View = tab.view;
  const nav = TABS.map((x) => (
    <button type="button" key={x.id} className={`${os === 'windows' ? 'win-nav-item' : 'mac-side-item'} ${x.id === tab.id ? 'active' : ''}`} aria-current={x.id === tab.id ? 'page' : undefined} onClick={() => setTabId(x.id)}>
      <Icon of={x.icon} size={15} /> <span>{tr(x.label)}</span>
    </button>
  ));
  const content = (
    <>
      {state.loadError && (
        <p className="form-error" role="alert">
          {tr(`error.${state.loadError}`)}
        </p>
      )}
      <View />
    </>
  );
  // 미리보기에서는 바탕 화면 전체에 빛이 번진다(창 밖까지). 실제 앱에서는 창 안에서 번진다.
  const glow = chrome ? null : <Ambient />;

  if (os === 'windows') {
    return (
      <section className="win-window" aria-label="ORVENIC Control Unit">
        {glow}
        {chrome && (
          <div className="win-titlebar">
            <div className="win-title-left">
              <BrandMark />
              <span>ORVENIC Control Unit</span>
            </div>
            <div className="win-captions" aria-hidden>
              <span className="win-cap-btn">─</span>
              <span className="win-cap-btn">□</span>
              <span className="win-cap-btn close">✕</span>
            </div>
          </div>
        )}
        <div className="win-shell-body">
          <nav className="win-nav-rail" aria-label="ORVENIC Control Unit">
            {nav}
          </nav>
          <main className="win-main-pane os-scroll">
            <div className="page">{content}</div>
          </main>
        </div>
      </section>
    );
  }
  return (
    <section className="mac-window" aria-label="ORVENIC Control Unit">
      {glow}
      <nav className="mac-sidebar" aria-label="ORVENIC Control Unit">
        {chrome ? (
          <div className="mac-traffic-lights" aria-hidden>
            <span className="mac-dot red" />
            <span className="mac-dot yellow" />
            <span className="mac-dot green" />
          </div>
        ) : (
          // 실제 창에서는 이 자리에 OS의 신호등 버튼이 겹쳐 그려진다. 잡고 끌 수 있는 빈 영역.
          <div className="mac-titlebar-space" data-tauri-drag-region />
        )}
        {nav}
      </nav>
      <div className="mac-main">
        <div className="mac-toolbar" data-tauri-drag-region>
          <strong>{backend.device.name}</strong>
        </div>
        <main className="mac-content os-scroll">
          <div className="page">{content}</div>
        </main>
      </div>
    </section>
  );
}

/** 브라우저 미리보기: 바탕 화면 위에 메인 창과 플라이아웃을 나란히 둔다. */
function Preview() {
  const { os, tr } = useUi();
  const bar = (
    <div className="preview-bar">
      <span className="meta-tag">{tr('demo.label')}</span>
      <nav className="segment" aria-label="OS">
        {(['windows', 'macos'] as const).map((id) => (
          <a key={id} href={`?platform=${id}`} aria-current={id === os ? 'page' : undefined}>
            {id === 'windows' ? 'Windows 11' : 'macOS'}
          </a>
        ))}
      </nav>
    </div>
  );
  if (os === 'windows') {
    return (
      <div className="preview">
        {bar}
        <div className="win-desktop-stage">
          <Ambient />
          <div className="win-workspace">
            <MainWindow chrome />
            <aside className="win-tray-flyout" aria-label={tr('desktop.favorites')}>
              <Flyout />
            </aside>
          </div>
          <div className="win-taskbar" aria-hidden>
            <span />
            <div className="win-taskbar-center">
              <div className="win-tb-icon active">
                <Icon of={SlidersHorizontal} size={16} />
              </div>
            </div>
            <div className="win-tray-cluster">
              <span className="win-tray-badge">
                <Icon of={SlidersHorizontal} size={12} /> Control Unit
              </span>
            </div>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="preview">
      {bar}
      <div className="mac-desktop-stage">
        <Ambient />
        <div className="mac-menubar" aria-hidden>
          <div className="mac-menubar-left">
            <span className="mac-menubar-item bold">Control Unit</span>
          </div>
          <div className="mac-menubar-right">
            <span className="mac-menubar-extra-btn">
              <Icon of={SlidersHorizontal} size={12} /> Control Unit
            </span>
          </div>
        </div>
        <div className="mac-workspace">
          <MainWindow chrome />
          <aside className="mac-popover-wrap" aria-label={tr('desktop.favorites')}>
            <div className="mac-popover-caret" />
            <div className="mac-popover">
              <Flyout />
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}

/** 실행 뒤 직접 바꾼 값이 있을 때, 덮어쓸지 먼저 묻는다. */
function UndoSheet() {
  const { app, state, tr } = useUi();
  const sheet = state.sheet?.kind === 'undo' ? state.sheet : null;
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (sheet && !dialog.open) dialog.showModal();
    if (!sheet && dialog.open) dialog.close();
  }, [sheet]);
  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby="undo-title"
      onClose={() => {
        // Esc로 닫은 경우
        if (app.getState().sheet) app.closeSheet();
      }}
    >
      {sheet && (
        <>
          <h2 id="undo-title">{tr('undo.title')}</h2>
          <p className="hint">{tr('undo.body')}</p>
          <ul>
            {sheet.plan.entries
              .filter((e) => e.conflict)
              .map((e) => (
                <li key={e.key}>{tr('undo.row', { name: e.targetName, current: formatValue(e.current, tr), before: formatValue(e.before, tr) })}</li>
              ))}
          </ul>
          <div className="exec-actions-row">
            <Btn primary onClick={() => void app.confirmUndo(true)}>
              {tr('undo.overwrite')}
            </Btn>
            <Btn onClick={() => void app.confirmUndo(false)}>{tr('undo.keep')}</Btn>
            <Btn onClick={() => app.closeSheet()}>{tr('common.cancel')}</Btn>
          </div>
        </>
      )}
    </dialog>
  );
}

function Toast() {
  const { app, state, tr, locale } = useUi();
  const notice = state.notice;
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => app.dismissNotice(), 5000);
    return () => clearTimeout(timer);
  }, [notice, app]);
  return (
    <div className="toast-region" role="status" aria-live="polite">
      {notice && (
        <div className="toast">
          {tr(`notice.${notice.key}`)}
          {notice.reason && ` · ${reasonLabel(locale, notice.reason)}`}
        </div>
      )}
    </div>
  );
}

const isConnected = (payload: unknown): boolean => typeof payload === 'object' && payload !== null && 'connected' in payload && payload.connected === true;

export function Root({ store, backend }: { store: App; backend: Backend }) {
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const [phones, setPhones] = useState<PhoneInfo[]>([]);
  const [relayConnected, setRelayConnected] = useState(backend.device.relay);
  // 인트로: 앱을 열 때 한 번. 트레이 플라이아웃에는 없다.
  const [intro, setIntro] = useState<'playing' | 'leaving' | 'done'>('playing');
  const reloadPhones = useCallback(() => void backend.phones().then(setPhones, (err: unknown) => console.error('phones', err)), [backend]);

  useEffect(() => {
    reloadPhones();
    const stops = [backend.on('phones', reloadPhones), backend.on('demo', reloadPhones), backend.on('relay', (payload) => setRelayConnected(isConnected(payload)))];
    return () => stops.forEach((stop) => stop());
  }, [backend, reloadPhones]);

  const locale = state.data.settings.locale;
  useEffect(() => {
    document.documentElement.lang = locale;
    void backend.native?.trayLabels(t(locale, 'desktop.openMain'), t(locale, 'desktop.quit'));
  }, [locale, backend]);

  const ui = useMemo<Ui>(
    () => ({
      app: store,
      state,
      backend,
      os: backend.device.platform,
      localId: backend.device.id,
      locale,
      tr: (key, params) => t(locale, key, params),
      phones,
      reloadPhones,
      relayConnected,
    }),
    [store, state, backend, locale, phones, reloadPhones, relayConnected],
  );

  if (!state.ready) return null;
  return (
    <UiContext.Provider value={ui}>
      {backend.view !== 'flyout' && intro !== 'done' && (
        <Intro locale={locale} demo={backend.view === 'preview'} onLeave={() => setIntro('leaving')} onDone={() => setIntro('done')} />
      )}
      {backend.view !== 'flyout' && intro === 'playing' ? null : backend.view === 'flyout' ? (
        <div className={ui.os === 'windows' ? 'win-tray-flyout' : 'mac-popover'}>
          <Ambient />
          <Flyout />
        </div>
      ) : (
        <div className={intro === 'leaving' ? 'main-enter' : undefined} style={{ display: 'contents' }}>
          {backend.view === 'main' ? <MainWindow chrome={false} /> : <Preview />}
        </div>
      )}
      <UndoSheet />
      <Toast />
    </UiContext.Provider>
  );
}
