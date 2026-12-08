import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App as Store, NO_ENTITLEMENT, type EntitlementState } from '@orvenic/core';
import { AppSignal, ComputerState, FavoritesBundle, type Locale } from '@orvenic/protocol';
import { Root } from './App';
import { demoBackend, tauriBackend, type Backend } from './backend';
import { applyGlass, GLASS_KEY } from './ui';
import './styles/design.css';
import './styles/app.css';

const params = new URLSearchParams(location.search);
const systemLocale: Locale = navigator.language.toLowerCase().startsWith('ko') ? 'ko' : 'en';

/** 폰이 서명해 보내고 Rust가 검증한 요금제를 스토어가 쓰는 모양으로 바꾼다. */
function entitlementFrom(proof: { tier: 'free' | 'pro' | 'cloud'; expiresAt: number } | null): EntitlementState {
  if (!proof) return NO_ENTITLEMENT;
  return {
    ...NO_ENTITLEMENT,
    lifetime: proof.tier === 'pro',
    subscription: proof.tier === 'cloud' ? { expiresAt: proof.expiresAt } : null,
    verifiedAt: Date.now(),
  };
}

/** Rust 허브(또는 데모의 가상 집)에서 일어난 일을 스토어에 반영한다. */
async function connect(store: Store, backend: Backend): Promise<void> {
  const { device, native } = backend;
  const state = store.getState();
  // 저장 데이터를 읽지 못한 상태에서는 아무것도 덮어쓰지 않는다.
  if (!state.loadError && !state.data.computers.some((c) => c.id === device.id)) {
    store.addComputer({ id: device.id, name: device.name, platform: device.platform, pubkey: device.pubkey, ips: device.ips, port: device.port, pairedAt: Date.now() });
  }

  backend.on('pc-state', (payload) => {
    const parsed = ComputerState.safeParse(payload);
    if (parsed.success) store.applyComputerState(device.id, parsed.data);
  });
  backend.on('demo', () => void store.refreshAll());

  if (native) {
    // 폰이 보낸 즐겨찾기는 Rust가 보관한다. 창이 둘이어도 먼저 꺼낸 쪽만 저장하고, 다른 창은 아래 'kv'로 따라온다.
    const takeFavorites = async () => {
      const bundle = FavoritesBundle.safeParse(await native.takeFavorites());
      if (bundle.success) store.importFavorites(bundle.data);
    };
    const syncEntitlement = async () => store.setEntitlement(entitlementFrom(await native.entitlement()));
    backend.on('favorites', () => void takeFavorites());
    // 등록 앱이 재생·멈춤·열림·닫힘 → 자동화. 창이 둘이면 메인 창만 실행한다(같은 프리셋이 두 번 돌지 않게).
    if (backend.view === 'main') {
      backend.on('app-signal', (payload) => {
        if (typeof payload !== 'object' || payload === null || !('appId' in payload) || !('signal' in payload)) return;
        const signal = AppSignal.safeParse(payload.signal);
        if (typeof payload.appId === 'string' && signal.success) void store.handleAppSignal(device.id, payload.appId, signal.data);
      });
    }
    backend.on('entitlement', () => void syncEntitlement());
    backend.on('kv', (payload) => {
      const from = typeof payload === 'object' && payload !== null && 'from' in payload ? payload.from : null;
      if (from !== native.windowLabel) void store.init().then(() => store.refreshAll());
    });
    await takeFavorites();
    await syncEntitlement();
  }
  await store.refreshAll();
}

async function start(): Promise<void> {
  const native = '__TAURI_INTERNALS__' in window;
  const lang = params.get('lang');
  const locale: Locale = lang === 'ko' || lang === 'en' ? lang : systemLocale;
  const backend = native ? await tauriBackend() : demoBackend(params.get('platform') === 'macos' ? 'macos' : 'windows', locale);
  document.documentElement.dataset.view = backend.view;
  document.documentElement.dataset.os = backend.device.platform;
  applyGlass(localStorage.getItem(GLASS_KEY) !== 'off');

  const store = new Store({
    surface: 'desktop',
    computers: backend.computers,
    lights: backend.lights,
    storage: backend.storage,
    defaultLocale: locale,
    seed: backend.seed,
    localComputerId: backend.device.id,
  });
  backend.bind(() => store.getState().data);
  await store.init();

  const root = document.getElementById('root');
  if (!root) throw new Error('#root is missing');
  createRoot(root).render(
    <StrictMode>
      <Root store={store} backend={backend} />
    </StrictMode>,
  );
  await connect(store, backend);
}

void start();
