/**
 * Philips Hue Bridge 로컬 API (CLIP v2) 클라이언트.
 * HTTPS 요청 자체는 플랫폼이 맡는다(데스크톱 Rust, 모바일 네이티브 모듈). Bridge 인증서는 Hue 사설 CA로
 * 서명돼 있어 일반 fetch로는 붙을 수 없기 때문이다. 이 파일은 요청 모양과 응답 해석만 담당한다.
 */
import type { Bridge, Light, LightPatch, LightState } from '@orvenic/protocol';
import { PortError, type LightPort } from './ports';

export interface HueRequest {
  bridge: Bridge;
  method: 'GET' | 'PUT' | 'POST';
  path: string;
  body?: unknown;
  appKey?: string;
}
/** 연결 실패는 throw, HTTP 오류는 status로 돌려준다. */
export type HueHttp = (req: HueRequest) => Promise<{ status: number; body: unknown }>;

export class HueError extends Error {
  constructor(public code: 'link_button' | 'unauthorized' | 'bad_response') {
    super(`hue: ${code}`);
  }
}

interface Resource {
  id: string;
  owner?: { rid: string };
  metadata?: { name?: string };
  on?: { on: boolean };
  dimming?: { brightness: number };
  color?: { xy: { x: number; y: number } };
  status?: string;
  mac_address?: string;
  product_data?: { model_id?: string };
}

async function resources(http: HueHttp, bridge: Bridge, appKey: string, path: string): Promise<Resource[]> {
  const res = await http({ bridge, method: 'GET', path: `/clip/v2/resource/${path}`, appKey });
  if (res.status === 401 || res.status === 403) throw new HueError('unauthorized');
  const data = (res.body as { data?: unknown } | null)?.data;
  if (res.status !== 200 || !Array.isArray(data)) throw new HueError('bad_response');
  return data as Resource[];
}

/** Bridge의 링크 버튼을 누른 뒤 30초 안에 호출하면 앱 키가 발급된다. */
export async function hueLink(http: HueHttp, bridge: Bridge, deviceName: string): Promise<string> {
  const res = await http({
    bridge,
    method: 'POST',
    path: '/api',
    body: { devicetype: `orvenic_cu#${deviceName.slice(0, 19)}`, generateclientkey: true },
  });
  const first = Array.isArray(res.body) ? (res.body[0] as { success?: { username?: string }; error?: { type?: number } }) : undefined;
  if (first?.success?.username) return first.success.username;
  if (first?.error?.type === 101) throw new HueError('link_button');
  throw new HueError('bad_response');
}

/** 인증 없이 읽을 수 있는 Bridge 식별 정보. 저장해 둔 bridge id와 같은 기기인지 확인하는 데 쓴다. */
export async function hueConfig(http: HueHttp, bridge: Bridge): Promise<{ bridgeId: string; name: string }> {
  const res = await http({ bridge, method: 'GET', path: '/api/0/config' });
  const body = res.body as { bridgeid?: string; name?: string } | null;
  if (res.status !== 200 || !body?.bridgeid) throw new HueError('bad_response');
  return { bridgeId: body.bridgeid.toLowerCase(), name: body.name ?? 'Hue Bridge' };
}

function toState(r: Resource, reachable: boolean, now: number): LightState {
  return {
    on: r.on?.on ?? false,
    brightness: Math.round(r.dimming?.brightness ?? (r.on?.on ? 100 : 0)),
    color: r.color ? xyToHex(r.color.xy.x, r.color.xy.y) : null,
    reachable,
    checkedAt: now,
  };
}

export async function hueLights(http: HueHttp, bridge: Bridge, appKey: string, now: number): Promise<{ light: Light; state: LightState }[]> {
  const [lights, links, devices] = await Promise.all([
    resources(http, bridge, appKey, 'light'),
    resources(http, bridge, appKey, 'zigbee_connectivity'),
    resources(http, bridge, appKey, 'device'),
  ]);
  const linkByDevice = new Map(links.map((z) => [z.owner?.rid, z]));
  const deviceById = new Map(devices.map((d) => [d.id, d]));
  return lights.map((r) => {
    const link = linkByDevice.get(r.owner?.rid);
    return {
      light: {
        id: `hue:${bridge.id}:${r.id}`,
        name: r.metadata?.name ?? 'Hue',
        transport: 'bridge',
        remoteId: r.id,
        bridgeId: bridge.id,
        uniqueId: link?.mac_address,
        model: r.owner ? deviceById.get(r.owner.rid)?.product_data?.model_id : undefined,
        caps: { brightness: r.dimming !== undefined, color: r.color !== undefined },
      },
      state: toState(r, link ? link.status === 'connected' : true, now),
    };
  });
}

export async function hueLightState(http: HueHttp, bridge: Bridge, appKey: string, remoteId: string, now: number): Promise<LightState> {
  const [light] = await resources(http, bridge, appKey, `light/${remoteId}`);
  if (!light) throw new HueError('bad_response');
  const links = await resources(http, bridge, appKey, 'zigbee_connectivity');
  const link = links.find((z) => z.owner?.rid === light.owner?.rid);
  return toState(light, link ? link.status === 'connected' : true, now);
}

export async function hueSetLight(http: HueHttp, bridge: Bridge, appKey: string, remoteId: string, patch: LightPatch): Promise<void> {
  const body: Record<string, unknown> = {};
  if (patch.on !== undefined) body.on = { on: patch.on };
  if (patch.brightness !== undefined) body.dimming = { brightness: Math.max(1, patch.brightness) };
  if (patch.color !== undefined) body.color = { xy: hexToXy(patch.color) };
  await put(http, bridge, appKey, `light/${remoteId}`, body);
}

export async function hueScenes(http: HueHttp, bridge: Bridge, appKey: string): Promise<{ id: string; name: string }[]> {
  return (await resources(http, bridge, appKey, 'scene')).map((s) => ({ id: s.id, name: s.metadata?.name ?? s.id }));
}

export async function hueRecallScene(http: HueHttp, bridge: Bridge, appKey: string, sceneId: string): Promise<void> {
  await put(http, bridge, appKey, `scene/${sceneId}`, { recall: { action: 'active' } });
}

async function put(http: HueHttp, bridge: Bridge, appKey: string, path: string, body: unknown): Promise<void> {
  const res = await http({ bridge, method: 'PUT', path: `/clip/v2/resource/${path}`, body, appKey });
  if (res.status === 401 || res.status === 403) throw new HueError('unauthorized');
  const errors = (res.body as { errors?: unknown[] } | null)?.errors;
  if (res.status !== 200 || (Array.isArray(errors) && errors.length > 0)) throw new HueError('bad_response');
}

/** Bridge 조명용 LightPort 조각. 승인이 풀렸으면 `bridge_unlinked`, 닿지 않으면 `light_unreachable`. */
export function hueLightPort(
  http: HueHttp,
  bridgeOf: (bridgeId: string) => Bridge | undefined,
  appKeyOf: (bridgeId: string) => Promise<string | null>,
  now: () => number,
): LightPort {
  async function session(bridgeId: string | undefined) {
    const bridge = bridgeId ? bridgeOf(bridgeId) : undefined;
    const appKey = bridge ? await appKeyOf(bridge.id) : null;
    if (!bridge || !appKey) throw new PortError('disconnected', 'bridge_unlinked');
    return { bridge, appKey };
  }
  async function guard<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (err) {
      if (err instanceof PortError) throw err;
      if (err instanceof HueError && err.code === 'unauthorized') throw new PortError('disconnected', 'bridge_unlinked');
      throw new PortError('disconnected', 'light_unreachable');
    }
  }
  return {
    getState: (light) =>
      guard(async () => {
        const { bridge, appKey } = await session(light.bridgeId);
        return hueLightState(http, bridge, appKey, light.remoteId, now());
      }),
    set: (light, patch) =>
      guard(async () => {
        const { bridge, appKey } = await session(light.bridgeId);
        await hueSetLight(http, bridge, appKey, light.remoteId, patch);
      }),
    recallScene: (bridgeId, sceneId) =>
      guard(async () => {
        const { bridge, appKey } = await session(bridgeId);
        await hueRecallScene(http, bridge, appKey, sceneId);
      }),
  };
}

// ── 색 변환 (sRGB D65 ↔ CIE xy) ──────────────────────────────────────────

export function hexToXy(hex: string): { x: number; y: number } {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92;
  }) as [number, number, number];
  const X = r * 0.4124 + g * 0.3576 + b * 0.1805;
  const Y = r * 0.2126 + g * 0.7152 + b * 0.0722;
  const Z = r * 0.0193 + g * 0.1192 + b * 0.9505;
  const sum = X + Y + Z;
  if (sum === 0) return { x: 0.3127, y: 0.329 }; // 검정 → 백색점
  return { x: round4(X / sum), y: round4(Y / sum) };
}

export function xyToHex(x: number, y: number): string {
  if (y <= 0) return '#FFFFFF';
  const X = x / y;
  const Z = (1 - x - y) / y;
  const linear = [X * 3.2406 - 1.5372 - Z * 0.4986, -X * 0.9689 + 1.8758 + Z * 0.0415, X * 0.0557 - 0.204 + Z * 1.057].map((c) =>
    Math.max(0, c),
  );
  const max = Math.max(...linear, 1e-6);
  return (
    '#' +
    linear
      .map((c) => {
        const n = c / max;
        const srgb = n <= 0.0031308 ? 12.92 * n : 1.055 * n ** (1 / 2.4) - 0.055;
        return Math.round(Math.min(1, srgb) * 255)
          .toString(16)
          .padStart(2, '0');
      })
      .join('')
      .toUpperCase()
  );
}

const round4 = (n: number) => Math.round(n * 10000) / 10000;
