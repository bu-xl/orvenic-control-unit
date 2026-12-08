/**
 * iOS·Android 실제 기기 뒷단.
 * - PC: 같은 Wi-Fi에서 OCU1(종단 암호화) WebSocket. 주소가 바뀌면 mDNS(_orvenic-cu._tcp)로 다시 찾는다.
 * - BLE 조명: 폰이 직접 쓴다. PC가 BLE 조명을 다룰 때도 이 폰에 요청한다(light.set / light.get).
 * - 저장: SQLite(kv), 비밀키·세션 토큰: SecureStore(키체인/키스토어).
 * - 결제: RevenueCat, 로그인: Apple(iOS 기본 시트) / Google·Android의 Apple(인앱 브라우저 → 릴레이 서버).
 */
import { AppState, PermissionsAndroid, Platform } from 'react-native';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';
import * as AppleAuthentication from 'expo-apple-authentication';
import * as WebBrowser from 'expo-web-browser';
import { BleManager, State as BleState, type Device } from 'react-native-ble-plx';
import Purchases, { type CustomerInfo } from 'react-native-purchases';
import Zeroconf from 'react-native-zeroconf';
import { NO_ENTITLEMENT, PortError, type App, type ComputerPort, type EntitlementState, type KeyValueStore, type LightPort } from '@orvenic/core';
import {
  bytesToHex,
  connectAsPhone,
  decodeQr,
  hexToBytes,
  newIdentity,
  openWebSocket,
  RpcError,
  signProof,
  type Computer,
  type ComputerState,
  type Identity,
  type Light,
  type LightPatch,
  type LightState,
  type Locale,
  type Peer,
} from '@orvenic/protocol';
import { effectiveTier } from '@orvenic/core';
import type { Account, MobileBackend, Product } from './types';

export type { MobileBackend } from './types';

// Hermes에는 crypto.getRandomValues가 없다. 암호 라이브러리(@noble)가 쓰므로 expo-crypto로 채운다.
if (!globalThis.crypto?.getRandomValues) {
  Object.defineProperty(globalThis, 'crypto', { value: { getRandomValues: Crypto.getRandomValues }, configurable: true });
}

const RELAY_URL = process.env.EXPO_PUBLIC_RELAY_URL ?? '';
const RC_KEY = Platform.OS === 'ios' ? process.env.EXPO_PUBLIC_RC_IOS_KEY : process.env.EXPO_PUBLIC_RC_ANDROID_KEY;
/** RevenueCat 상품 ID. 스토어 콘솔에 같은 ID로 만든다(RELEASE_RUNBOOK 참고). */
const PRODUCT_IDS: Record<Product, string> = { pro: 'orvenic_pro_lifetime', cloud_monthly: 'orvenic_cloud_monthly', cloud_yearly: 'orvenic_cloud_yearly' };
const PROOF_MS = 7 * 86_400_000;

// ── 저장 ────────────────────────────────────────────────────────────────

async function sqliteStore(): Promise<KeyValueStore> {
  const db = await SQLite.openDatabaseAsync('control-unit.db');
  await db.execAsync('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY NOT NULL, v TEXT NOT NULL)');
  return {
    get: async (k) => (await db.getFirstAsync<{ v: string }>('SELECT v FROM kv WHERE k = ?', k))?.v ?? null,
    set: async (k, v) => {
      await db.runAsync('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, v);
    },
  };
}

async function phoneIdentity(): Promise<{ identity: Identity; phoneId: string }> {
  let secret = await SecureStore.getItemAsync('phone.secret');
  let phoneId = await SecureStore.getItemAsync('phone.id');
  if (!secret || !phoneId) {
    const fresh = newIdentity();
    secret = bytesToHex(fresh.secret);
    phoneId = Crypto.randomUUID();
    await SecureStore.setItemAsync('phone.secret', secret);
    await SecureStore.setItemAsync('phone.id', phoneId);
  }
  return { identity: newIdentity(hexToBytes(secret)), phoneId };
}

// ── PC 연결 ─────────────────────────────────────────────────────────────

const portError = (err: unknown): PortError => {
  if (err instanceof PortError) return err;
  if (err instanceof RpcError) {
    switch (err.code) {
      case 'unsupported':
      case 'output_unavailable':
      case 'not_allowed':
      case 'timeout':
      case 'disconnected':
        return new PortError(err.code);
      default:
        return new PortError('disconnected');
    }
  }
  return new PortError('disconnected');
};

/** mDNS로 같은 id의 PC를 찾아 최신 주소를 돌려준다. 못 찾으면 null. */
function findByMdns(computerId: string, timeoutMs = 3500): Promise<{ ips: string[]; port: number } | null> {
  return new Promise((resolve) => {
    const zc = new Zeroconf();
    const finish = (value: { ips: string[]; port: number } | null) => {
      clearTimeout(timer);
      zc.stop();
      zc.removeDeviceListeners();
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    zc.on('resolved', (service: { txt?: Record<string, string>; addresses?: string[]; port?: number }) => {
      if (service.txt?.id === computerId && service.addresses?.length && service.port) finish({ ips: service.addresses.filter((a) => !a.includes(':')), port: service.port });
    });
    zc.on('error', () => finish(null));
    zc.scan('orvenic-cu', 'tcp', 'local.');
  });
}

async function openFirst(ips: string[], port: number): Promise<Awaited<ReturnType<typeof openWebSocket>>> {
  let last: unknown = new PortError('disconnected');
  for (const ip of ips) {
    try {
      return await openWebSocket(`ws://${ip}:${port}`, 2500);
    } catch (err) {
      last = err;
    }
  }
  throw last;
}

// ── BLE 조명 (Philips Hue Bluetooth) ────────────────────────────────────
// 공개 역공학 자료(예: github.com/npaun/philble) 기준의 GATT 값이다. 제조사 공식 문서가 아니므로
// 실제 전구에서 확인이 필요하다. 다른 제조사 전구는 지원하지 않는다.
const HUE_SERVICE = '932c32bd-0000-47a2-835a-a8d455b859dd';
const HUE_POWER = '932c32bd-0002-47a2-835a-a8d455b859dd';
const HUE_BRIGHTNESS = '932c32bd-0003-47a2-835a-a8d455b859dd';
const HUE_COLOR = '932c32bd-0005-47a2-835a-a8d455b859dd';
const SIGNIFY_ADVERTISED = '0000fe0f-0000-1000-8000-00805f9b34fb';

const b64 = (bytes: number[]): string => btoa(String.fromCharCode(...bytes));
const unb64 = (text: string): number[] => Array.from(atob(text), (ch) => ch.charCodeAt(0));

/** sRGB 16진 색 → CIE xy (Hue가 받는 색 좌표) */
function hexToXy(hex: string): [number, number] {
  const lin = (v: number) => (v > 0.04045 ? ((v + 0.055) / 1.055) ** 2.4 : v / 12.92);
  const channel = (i: number) => lin(parseInt(hex.slice(i, i + 2), 16) / 255);
  const r = channel(1);
  const g = channel(3);
  const b = channel(5);
  const X = r * 0.4124 + g * 0.3576 + b * 0.1805;
  const Y = r * 0.2126 + g * 0.7152 + b * 0.0722;
  const Z = r * 0.0193 + g * 0.1192 + b * 0.9505;
  const sum = X + Y + Z || 1;
  return [X / sum, Y / sum];
}
const u16 = (v: number) => {
  const n = Math.round(Math.min(1, Math.max(0, v)) * 0xffff);
  return [n & 0xff, n >> 8];
};

class BleLights {
  private manager = new BleManager();
  private devices = new Map<string, Device>();
  /** 전구에서 색을 다시 읽으면 xy라 정확한 원래 hex로 되돌릴 수 없다. 마지막으로 보낸 색을 기억한다. */
  private lastColor = new Map<string, string>();

  async ready(): Promise<void> {
    if (Platform.OS === 'android' && Number(Platform.Version) >= 31) {
      const result = await PermissionsAndroid.requestMultiple([PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN, PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT]);
      if (Object.values(result).some((r) => r !== PermissionsAndroid.RESULTS.GRANTED)) throw new PortError('disconnected', 'light_unreachable');
    }
    if ((await this.manager.state()) !== BleState.PoweredOn) throw new PortError('disconnected', 'light_unreachable');
  }

  scan(phoneId: string, ms = 6000): Promise<Light[]> {
    return this.ready().then(
      () =>
        new Promise((resolve) => {
          const found = new Map<string, Light>();
          this.manager.startDeviceScan(null, { allowDuplicates: false }, (err, device) => {
            if (err || !device) return;
            const hue = device.serviceUUIDs?.some((u) => u.toLowerCase() === SIGNIFY_ADVERTISED || u.toLowerCase() === HUE_SERVICE) ?? false;
            if (!hue || found.has(device.id)) return;
            found.set(device.id, {
              id: `ble-${device.id.replace(/[^a-zA-Z0-9]/g, '').toLowerCase()}`,
              name: device.localName ?? device.name ?? 'Hue Bluetooth',
              transport: 'ble',
              remoteId: device.id,
              caps: { brightness: true, color: true },
              hostPhoneId: phoneId,
            });
          });
          setTimeout(() => {
            void this.manager.stopDeviceScan();
            resolve([...found.values()]);
          }, ms);
        }),
    );
  }

  private async device(remoteId: string): Promise<Device> {
    const known = this.devices.get(remoteId);
    if (known && (await known.isConnected())) return known;
    await this.ready();
    try {
      const device = await this.manager.connectToDevice(remoteId, { timeout: 6000 });
      await device.discoverAllServicesAndCharacteristics();
      device.onDisconnected(() => this.devices.delete(remoteId));
      this.devices.set(remoteId, device);
      return device;
    } catch {
      throw new PortError('disconnected', 'light_unreachable');
    }
  }

  async set(remoteId: string, patch: LightPatch): Promise<void> {
    const d = await this.device(remoteId);
    const write = (char: string, bytes: number[]) => d.writeCharacteristicWithResponseForService(HUE_SERVICE, char, b64(bytes));
    if (patch.on !== undefined) await write(HUE_POWER, [patch.on ? 1 : 0]);
    if (patch.brightness !== undefined) await write(HUE_BRIGHTNESS, [Math.max(1, Math.round((patch.brightness / 100) * 254))]);
    if (patch.color) {
      const [x, y] = hexToXy(patch.color);
      await write(HUE_COLOR, [...u16(x), ...u16(y)]);
      this.lastColor.set(remoteId, patch.color);
    }
  }

  async get(remoteId: string): Promise<LightState> {
    try {
      const d = await this.device(remoteId);
      const read = async (char: string) => unb64((await d.readCharacteristicForService(HUE_SERVICE, char)).value ?? '');
      const [power] = await read(HUE_POWER);
      const [level] = await read(HUE_BRIGHTNESS);
      return { on: power === 1, brightness: Math.round(((level ?? 0) / 254) * 100), color: this.lastColor.get(remoteId) ?? null, reachable: true, checkedAt: Date.now() };
    } catch {
      return { on: false, brightness: 0, color: null, reachable: false, checkedAt: Date.now() };
    }
  }
}

// ── 결제·로그인 ─────────────────────────────────────────────────────────

const fromCustomer = (info: CustomerInfo): EntitlementState => {
  const cloud = info.entitlements.active.cloud;
  return {
    ...NO_ENTITLEMENT,
    lifetime: Boolean(info.entitlements.active.pro),
    subscription: cloud ? { expiresAt: cloud.expirationDate ? Date.parse(cloud.expirationDate) : Number.MAX_SAFE_INTEGER } : null,
    verifiedAt: Date.now(),
  };
};

async function relayLogin(path: string, body: unknown): Promise<string> {
  if (!RELAY_URL) throw new Error('relay_not_configured');
  const res = await fetch(`${RELAY_URL}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`login_${res.status}`);
  const { token, userId } = (await res.json()) as { token: string; userId: string };
  await SecureStore.setItemAsync('session.token', token);
  await SecureStore.setItemAsync('session.user', userId);
  return userId;
}

async function signIn(provider: 'apple' | 'google'): Promise<Account> {
  if (provider === 'apple' && Platform.OS === 'ios') {
    const credential = await AppleAuthentication.signInAsync({ requestedScopes: [] });
    if (!credential.identityToken) throw new Error('no_identity_token');
    const userId = await relayLogin('/v1/auth/apple', { idToken: credential.identityToken });
    await SecureStore.setItemAsync('session.provider', provider);
    return { provider, userId };
  }
  // Galaxy의 Apple, 양쪽의 Google: 인앱 브라우저로 로그인하고 앱 스킴으로 1회용 코드를 받는다.
  const result = await WebBrowser.openAuthSessionAsync(`${RELAY_URL}/v1/auth/${provider}/start`, 'orvenic://auth');
  if (result.type !== 'success') throw new Error('login_cancelled');
  const code = new URL(result.url).searchParams.get('code');
  if (!code) throw new Error('login_failed');
  const userId = await relayLogin('/v1/auth/exchange', { code });
  await SecureStore.setItemAsync('session.provider', provider);
  return { provider, userId };
}

// ── 조립 ────────────────────────────────────────────────────────────────

export async function createBackend(locale: Locale): Promise<MobileBackend> {
  const [{ identity, phoneId }, storage] = await Promise.all([phoneIdentity(), sqliteStore()]);
  const phoneName = Platform.OS === 'ios' ? 'iPhone' : 'Android';
  const ble = new BleLights();
  const peers = new Map<string, Promise<Peer>>();
  let store: App | null = null;
  if (RC_KEY) Purchases.configure({ apiKey: RC_KEY });

  const computerOf = (id: string): Computer => {
    const pc = store?.getState().data.computers.find((c) => c.id === id);
    if (!pc) throw new PortError('disconnected');
    return pc;
  };

  /** 연결된 PC에 이 폰의 요금제를 서명해 알린다(PC 쪽 즐겨찾기 개수 등). */
  const sendProof = async (peer: Peer) => {
    if (!store) return;
    const tier = effectiveTier(store.getState().entitlement, Date.now());
    const issuedAt = Date.now();
    await peer.call('entitlement.put', signProof(identity, { tier, phoneId, issuedAt, expiresAt: issuedAt + PROOF_MS })).catch(() => undefined);
  };

  const wire = (computerId: string, peer: Peer): Peer => {
    peer.onEvent = (ev, d) => {
      if (ev === 'state' && store) store.applyComputerState(computerId, d as ComputerState);
    };
    peer.onRequest = async (m, p) => {
      const { remoteId, patch } = p as { remoteId: string; patch?: LightPatch };
      if (m === 'light.set' && patch) {
        await ble.set(remoteId, patch);
        return { verified: true };
      }
      if (m === 'light.get') return ble.get(remoteId);
      throw new RpcError('unsupported', m);
    };
    peer.onClose = () => peers.delete(computerId);
    void sendProof(peer);
    return peer;
  };

  const peerFor = (computerId: string): Promise<Peer> => {
    const existing = peers.get(computerId);
    if (existing) return existing;
    const connecting = (async () => {
      const pc = computerOf(computerId);
      const resume = (ips: string[], port: number) =>
        openFirst(ips, port).then((t) => connectAsPhone(t, { identity, phoneId, phoneName, computerId, computerPub: pc.pubkey }));
      try {
        return wire(computerId, await resume(pc.ips, pc.port));
      } catch {
        const moved = await findByMdns(computerId);
        if (!moved) throw new PortError('disconnected');
        return wire(computerId, await resume(moved.ips, moved.port));
      }
    })();
    peers.set(computerId, connecting);
    connecting.catch(() => peers.delete(computerId));
    return connecting;
  };

  /** 캐시된 연결을 버린다. 폰이 잠기면 iOS가 소켓을 끊는데 onClose가 오지 않을 때가 있어, 죽은 연결을 계속 쓰던 것이 '다시 연결 안 됨'의 원인이었다. */
  const drop = (computerId: string) => {
    const peer = peers.get(computerId);
    peers.delete(computerId);
    void peer?.then((p) => p.close(), () => undefined);
  };

  const call = async <T>(computerId: string, run: (peer: Peer) => Promise<T>): Promise<T> => {
    try {
      return await run(await peerFor(computerId));
    } catch (first) {
      // 끊겼거나 응답이 없으면 연결을 새로 열어 한 번만 다시 보낸다(요청마다 op가 있어 PC가 중복 실행하지 않는다).
      const code = first instanceof RpcError ? first.code : 'disconnected';
      if (code !== 'disconnected' && code !== 'timeout') throw portError(first);
      drop(computerId);
      try {
        return await run(await peerFor(computerId));
      } catch (err) {
        throw portError(err);
      }
    }
  };

  const computers: ComputerPort = {
    getState: (id) => call(id, (p) => p.call('state.get', {})),
    setOutput: (id, outputId, op) => call(id, (p) => p.call('audio.setOutput', { outputId }, { op })).then(() => undefined),
    setVolume: (id, volume, op) => call(id, (p) => p.call('audio.setVolume', { volume }, { op })).then(() => undefined),
    setMute: (id, muted, op) => call(id, (p) => p.call('audio.setMute', { muted }, { op })).then(() => undefined),
    setMicMute: (id, muted, op) => call(id, (p) => p.call('mic.setMute', { muted }, { op })).then(() => undefined),
    launchApp: (id, appId, op) => call(id, (p) => p.call('app.launch', { appId }, { op })),
  };

  const lights: LightPort = {
    getState: async (light) => {
      // ponytail: 폰에서 Hue Bridge(HTTPS, 자체 서명 인증서)는 아직 못 쓴다. 브리지 조명은 PC 프로그램이 제어한다.
      // 폰에서도 쓰려면 Hue 루트 인증서만 믿는 네이티브 HTTPS 모듈이 필요하다.
      if (light.transport !== 'ble') throw new PortError('unsupported');
      return ble.get(light.remoteId);
    },
    set: async (light, patch) => {
      if (light.transport !== 'ble') throw new PortError('unsupported');
      await ble.set(light.remoteId, patch);
    },
    recallScene: async () => {
      throw new PortError('unsupported');
    },
  };

  return {
    kind: 'device',
    phoneId,
    phoneName,
    computers,
    lights,
    storage,
    demo: null,
    pushFavorites: (computerId, bundle) => call(computerId, (p) => p.call('favorites.put', bundle)).then(() => undefined),
    attach: (app) => {
      store = app;
      // 화면으로 돌아오면 이전 연결을 모두 버리고 새로 붙는다. 백그라운드로 가면 깔끔하게 끊는다(어차피 iOS가 멈춘다).
      const sub = AppState.addEventListener('change', (next) => {
        if (next === 'background' || next === 'active') for (const id of [...peers.keys()]) drop(id);
        if (next === 'active') void app.refreshAll();
      });
      return () => {
        sub.remove();
        store = null;
        for (const peer of peers.values()) void peer.then((p) => p.close(), () => undefined);
        peers.clear();
      };
    },
    pair: async (qrText) => {
      const qr = decodeQr(qrText, Date.now());
      const transport = await openFirst(qr.ips, qr.port);
      const peer = await connectAsPhone(transport, { identity, phoneId, phoneName, computerId: qr.id, computerPub: qr.pub, pairingNonce: hexToBytes(qr.nonce) });
      peers.set(qr.id, Promise.resolve(wire(qr.id, peer)));
      return { id: qr.id, name: qr.name, platform: qr.platform, pubkey: qr.pub, ips: qr.ips, port: qr.port, pairedAt: Date.now() };
    },
    unpair: async (computerId) => {
      const peer = peers.get(computerId);
      peers.delete(computerId);
      if (peer) (await peer.catch(() => null))?.close();
    },
    scanLights: () => ble.scan(phoneId),
    billing: {
      prices: async () => {
        if (!RC_KEY) return null;
        const products = await Purchases.getProducts(Object.values(PRODUCT_IDS));
        const price = (id: string) => products.find((p) => p.identifier === id)?.priceString;
        const pro = price(PRODUCT_IDS.pro);
        const monthly = price(PRODUCT_IDS.cloud_monthly);
        const yearly = price(PRODUCT_IDS.cloud_yearly);
        return pro && monthly && yearly ? { pro, cloud_monthly: monthly, cloud_yearly: yearly } : null;
      },
      purchase: async (product) => {
        const [item] = await Purchases.getProducts([PRODUCT_IDS[product]]);
        if (!item) throw new Error('product_missing');
        const userId = await SecureStore.getItemAsync('session.user');
        // 구독은 로그인한 계정에 묶어야 서버(웹훅)가 계정의 요금제를 안다.
        if (userId) await Purchases.logIn(userId);
        return fromCustomer((await Purchases.purchaseStoreProduct(item)).customerInfo);
      },
      restore: async () => fromCustomer(await Purchases.restorePurchases()),
    },
    account: {
      current: async () => {
        const [userId, provider] = await Promise.all([SecureStore.getItemAsync('session.user'), SecureStore.getItemAsync('session.provider')]);
        return userId && (provider === 'apple' || provider === 'google') ? { provider, userId } : null;
      },
      signIn,
      // TODO(확인필요): 릴레이에 이메일 로그인(코드 발송·검증)이 아직 없다. 스키마(users.provider)와 메일 발송 업체를 정한 뒤 연결한다.
      emailStart: async () => {
        throw new Error('email_unavailable');
      },
      emailVerify: async () => {
        throw new Error('email_unavailable');
      },
      signOut: async () => {
        await Promise.all(['session.token', 'session.user', 'session.provider'].map((k) => SecureStore.deleteItemAsync(k)));
        if (RC_KEY) await Purchases.logOut().catch(() => undefined);
      },
    },
  };
}
