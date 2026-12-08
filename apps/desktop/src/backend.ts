/**
 * 화면이 쓰는 뒷단. 두 가지가 있다.
 * - tauriBackend: 실제 앱. Rust 허브에 명령을 보낸다.
 * - demoBackend: 브라우저 미리보기·데모 모드. 가상의 집(DemoWorld)을 쓴다.
 */
import {
  DEMO,
  DemoWorld,
  hueLightPort,
  hueLink,
  memoryStore,
  PortError,
  type ComputerPort,
  type HueHttp,
  type KeyValueStore,
  type LightPort,
} from '@orvenic/core';
import { encodeQr, type Bridge, type ComputerState, type LightPatch, type LightState, type Locale, type Snapshot } from '@orvenic/protocol';

export interface PhoneInfo {
  id: string;
  name: string;
  pairedAt: number;
  online: boolean;
}

export interface AppEntry {
  id: string;
  name: string;
  kind: 'app' | 'url';
  target: string;
}

export interface Device {
  id: string;
  name: string;
  platform: 'windows' | 'macos';
  pubkey: string;
  ips: string[];
  port: number;
  /** 집 밖 연결용 릴레이에 붙어 있는가 (시작 시점 값. 이후 변화는 'relay' 이벤트) */
  relay: boolean;
}

export type BackendEvent = 'pc-state' | 'phones' | 'favorites' | 'entitlement' | 'relay' | 'kv' | 'demo' | 'app-signal';

/** 실제 앱에서만 되는 일. 데모에서는 null이고 화면은 해당 조작을 감춘다. */
export interface Native {
  removePhone(id: string): Promise<void>;
  apps(): Promise<AppEntry[]>;
  /** 파일 선택 창을 띄워 앱을 고른다. 취소하면 null. */
  pickApp(): Promise<string | null>;
  addApp(kind: 'app' | 'url', name: string, target: string): Promise<void>;
  removeApp(id: string): Promise<void>;
  openSoundSettings(): Promise<void>;
  /** 이 컴퓨터가 그 Bridge를 직접 제어하도록 승인됐는가 */
  bridgeLinked(bridgeId: string): Promise<boolean>;
  /** Bridge의 링크 버튼을 누른 뒤 호출한다. 버튼을 안 눌렀으면 HueError('link_button'). */
  linkBridge(bridge: Bridge, deviceName: string): Promise<void>;
  autostart: { get(): Promise<boolean>; set(on: boolean): Promise<void> };
  /** 새 버전이 있으면 버전과 설치 함수를 준다. 설치가 끝나면 앱이 다시 시작된다. */
  checkUpdate(): Promise<{ version: string; install(): Promise<void> } | null>;
  trayLabels(open: string, quit: string): Promise<void>;
  takeFavorites(): Promise<unknown>;
  entitlement(): Promise<{ tier: 'free' | 'pro' | 'cloud'; expiresAt: number } | null>;
  /** 트레이 플라이아웃에서 메인 창을 연다 */
  openMain(): Promise<void>;
  /** 이 컴퓨터의 집 밖 연결을 끊고 저장된 릴레이 토큰을 지운다 */
  relayStop(): Promise<void>;
  windowLabel: string;
}

export interface Backend {
  device: Device;
  /** main = 메인 창, flyout = 트레이 플라이아웃, preview = 브라우저에서 둘을 함께 보여 주는 미리보기 */
  view: 'main' | 'flyout' | 'preview';
  computers: ComputerPort;
  lights: LightPort;
  storage: KeyValueStore;
  seed?: () => Snapshot;
  demo: DemoWorld | null;
  native: Native | null;
  /** 조명 포트가 Bridge·담당 폰 정보를 읽을 곳을 알려 준다(스토어를 만든 뒤 한 번). */
  bind(data: () => Snapshot): void;
  pairingStart(): Promise<{ qr: string; exp: number }>;
  pairingStop(): Promise<void>;
  phones(): Promise<PhoneInfo[]>;
  on(event: BackendEvent, handler: (payload: unknown) => void): () => void;
}

/** Rust가 돌려준 {code,msg} 오류를 실행 엔진이 아는 오류로 바꾼다. */
function portError(err: unknown): PortError {
  const code = typeof err === 'object' && err !== null && 'code' in err ? String(err.code) : '';
  switch (code) {
    case 'unsupported':
    case 'output_unavailable':
    case 'not_allowed':
    case 'timeout':
      return new PortError(code);
    case 'phone_required':
      return new PortError('disconnected', 'phone_required');
    default:
      return new PortError('disconnected');
  }
}

export async function tauriBackend(): Promise<Backend> {
  const [{ invoke }, { listen }, { getCurrentWebviewWindow }] = await Promise.all([
    import('@tauri-apps/api/core'),
    import('@tauri-apps/api/event'),
    import('@tauri-apps/api/webviewWindow'),
  ]);
  const device = await invoke<Device>('device_info');
  const windowLabel = getCurrentWebviewWindow().label;
  let data: () => Snapshot = () => {
    throw new Error('backend.bind was not called');
  };

  const pc = <T>(action: Record<string, unknown>) => invoke<T>('pc', { action }).catch((err: unknown) => Promise.reject(portError(err)));
  const computers: ComputerPort = {
    getState: () => pc<ComputerState>({ type: 'state' }),
    setOutput: async (_, outputId) => void (await pc({ type: 'setOutput', outputId })),
    setVolume: async (_, volume) => void (await pc({ type: 'setVolume', volume: Math.round(volume) })),
    setMute: async (_, muted) => void (await pc({ type: 'setMute', muted })),
    setMicMute: async (_, muted) => void (await pc({ type: 'setMicMute', muted })),
    launchApp: (_, appId) => pc<{ verified: boolean }>({ type: 'launch', appId }),
  };

  const http: HueHttp = (req) => invoke('hue_request', { ip: req.bridge.ip, method: req.method, path: req.path, body: req.body, appKey: req.appKey });
  const hueKey = (bridgeId: string) => invoke<string | null>('hue_key_get', { bridgeId });
  const hue = hueLightPort(http, (id) => data().bridges.find((b) => b.id === id), hueKey, Date.now);
  // BLE 조명은 이 컴퓨터가 직접 닿지 못한다. 조명 담당 폰에 부탁한다.
  const viaPhone = <T>(method: 'light.set' | 'light.get', params: { remoteId: string; patch?: LightPatch }) =>
    invoke<T>('phone_call', { phoneId: data().settings.bleHostPhoneId ?? undefined, method, params }).catch((err: unknown) => Promise.reject(portError(err)));
  const lights: LightPort = {
    getState: (light) => (light.transport === 'ble' ? viaPhone<LightState>('light.get', { remoteId: light.remoteId }) : hue.getState(light)),
    set: async (light, patch, op) => {
      if (light.transport === 'ble') await viaPhone('light.set', { remoteId: light.remoteId, patch });
      else await hue.set(light, patch, op);
    },
    recallScene: (bridgeId, sceneId, op) => hue.recallScene(bridgeId, sceneId, op),
  };

  const native: Native = {
    windowLabel,
    removePhone: (id) => invoke('phone_remove', { id }),
    apps: () => invoke('apps_list'),
    pickApp: async () => {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const filters = device.platform === 'windows' ? [{ name: 'App', extensions: ['exe', 'lnk'] }] : [{ name: 'App', extensions: ['app'] }];
      const picked = await open({ multiple: false, directory: false, filters, defaultPath: device.platform === 'macos' ? '/Applications' : undefined });
      return typeof picked === 'string' ? picked : null;
    },
    addApp: async (kind, name, target) => void (await invoke('app_add', { kind, name, target })),
    removeApp: (id) => invoke('app_remove', { id }),
    openSoundSettings: () => invoke('open_sound_settings'),
    bridgeLinked: async (bridgeId) => (await hueKey(bridgeId)) !== null,
    linkBridge: async (bridge, deviceName) => invoke('hue_key_set', { bridgeId: bridge.id, key: await hueLink(http, bridge, deviceName) }),
    autostart: {
      get: async () => (await import('@tauri-apps/plugin-autostart')).isEnabled(),
      set: async (on) => {
        const plugin = await import('@tauri-apps/plugin-autostart');
        await (on ? plugin.enable() : plugin.disable());
      },
    },
    checkUpdate: async () => {
      const update = await (await import('@tauri-apps/plugin-updater')).check();
      if (!update) return null;
      return {
        version: update.version,
        install: async () => {
          await update.downloadAndInstall();
          await (await import('@tauri-apps/plugin-process')).relaunch();
        },
      };
    },
    trayLabels: (open, quit) => invoke('tray_labels', { open, quit }),
    takeFavorites: () => invoke('favorites_take'),
    entitlement: () => invoke('entitlement_get'),
    openMain: async () => {
      const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
      const main = await WebviewWindow.getByLabel('main');
      await main?.show();
      await main?.setFocus();
    },
    relayStop: () => invoke('relay_stop'),
  };

  return {
    device,
    view: windowLabel === 'flyout' ? 'flyout' : 'main',
    computers,
    lights,
    storage: { get: (key) => invoke('kv_get', { key }), set: (key, value) => invoke('kv_set', { key, value }) },
    demo: null,
    native,
    bind: (source) => {
      data = source;
    },
    pairingStart: () => invoke('pairing_start'),
    pairingStop: () => invoke('pairing_stop'),
    phones: () => invoke('phones_list'),
    on: (event, handler) => {
      const stop = listen(event, (e) => handler(e.payload));
      return () => void stop.then((unlisten) => unlisten());
    },
  };
}

const randomHex = (bytes: number) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('');

export function demoBackend(platform: 'windows' | 'macos', locale: Locale): Backend {
  const world = new DemoWorld({ latencyMs: 220, locale });
  const id = platform === 'windows' ? DEMO.win : DEMO.mac;
  const seed = world.seed(locale);
  const self = seed.computers.find((c) => c.id === id);
  const listeners = new Set<(payload: unknown) => void>();
  world.onChange(() => listeners.forEach((notify) => notify(null)));
  return {
    device: { id, name: self?.name ?? id, platform, pubkey: self?.pubkey ?? '', ips: self?.ips ?? [], port: self?.port ?? 47821, relay: false },
    view: 'preview',
    computers: world.computerPort(),
    lights: world.lightPort('desktop'),
    storage: memoryStore(),
    seed: () => seed,
    demo: world,
    native: null,
    bind: () => {},
    // 실제 형식의 QR을 그리지만 받는 쪽이 없는 시연용 값이다.
    pairingStart: async () => {
      const exp = Date.now() + 60_000;
      const payload = { v: 1 as const, id, name: self?.name ?? id, platform, ips: ['192.168.0.10'], port: 47821, nonce: randomHex(32), pub: randomHex(32), exp };
      return { qr: encodeQr(payload), exp };
    },
    pairingStop: async () => {},
    phones: async () => [{ id: DEMO.phone, name: locale === 'ko' ? '내 iPhone' : 'My iPhone', pairedAt: Date.now() - 86_400_000, online: world.situation().phoneBleReady }],
    on: (event, handler) => {
      if (event !== 'demo') return () => {};
      listeners.add(handler);
      return () => void listeners.delete(handler);
    },
  };
}
