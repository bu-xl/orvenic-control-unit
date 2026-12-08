/**
 * 데모 모드의 가상 집. 실제 PC·조명 없이 모든 흐름(절전, 헤드셋 분리, 폰 BLE 끊김, 조명 전원 차단,
 * PC에서 직접 볼륨 변경)을 재현한다. 스토어 심사, 웹 미리보기, 시나리오 테스트가 같은 구현을 쓴다.
 * 여기서의 "성공"은 가상 기기의 상태가 실제로 바뀌었다는 뜻이며, 결과를 꾸며내지 않는다.
 */
import type { Computer, ComputerState, Light, LightPatch, LightState, Locale, Snapshot } from '@orvenic/protocol';
import { SCHEMA_VERSION } from '@orvenic/protocol';
import { PortError, type ComputerPort, type LightPort } from './ports';

const NAMES = {
  ko: {
    win: '작업용 데스크톱', mac: 'MacBook Pro', winSpk: '모니터 스피커', winHs: '무선 헤드셋', winTv: '거실 TV (HDMI)',
    macSpk: 'MacBook Pro 스피커', macHs: 'AirPods Pro', desk: '책상 조명', shelf: '선반 조명', monitor: '모니터 뒤 조명',
    ceiling: '천장 조명', gDesk: '책상', gRoom: '방 전체', game: '게임 시작', work: '업무', movie: '영화', home: '홈',
  },
  en: {
    win: 'Work Desktop', mac: 'MacBook Pro', winSpk: 'Monitor Speakers', winHs: 'Wireless Headset', winTv: 'Living Room TV (HDMI)',
    macSpk: 'MacBook Pro Speakers', macHs: 'AirPods Pro', desk: 'Desk Lamp', shelf: 'Shelf Light', monitor: 'Monitor Backlight',
    ceiling: 'Ceiling Light', gDesk: 'Desk', gRoom: 'Whole Room', game: 'Game Time', work: 'Work', movie: 'Movie', home: 'Home',
  },
} as const;

export const DEMO = { win: 'demo-win', mac: 'demo-mac', phone: 'demo-phone', bridge: 'demo-bridge', scene: 'scene-movie' } as const;

interface DemoLight extends LightState {
  /** 벽 스위치·전원. 꺼져 있으면 어떤 경로로도 닿지 않는다. */
  powered: boolean;
}

export interface DemoCall {
  target: string;
  method: string;
  value: unknown;
  op: string;
}

export class DemoWorld {
  /** 가상 기기가 실제로 수행한 명령. 같은 op로 다시 온 요청은 기록되지 않는다(= 다시 실행되지 않았다). */
  calls: DemoCall[] = [];
  latencyMs: number;
  /** 폰 앱이 열려 있고 조명과 Bluetooth로 닿는 상태인가 */
  phoneBleReady = true;
  private now: () => number;
  private ops = new Set<string>();
  private asleep: Record<string, boolean> = { [DEMO.win]: false, [DEMO.mac]: false };
  private pcs: Record<string, ComputerState>;
  private lightStates: Record<string, DemoLight>;
  private listeners = new Set<(change: { kind: 'computer' | 'light'; id: string }) => void>();

  constructor(opts: { latencyMs?: number; now?: () => number; locale?: Locale } = {}) {
    this.latencyMs = opts.latencyMs ?? 0;
    this.now = opts.now ?? Date.now;
    const n = NAMES[opts.locale ?? 'ko'];
    const t = this.now();
    this.pcs = {
      [DEMO.win]: {
        outputs: [
          { id: 'win-spk', name: n.winSpk, kind: 'speaker', connected: true },
          { id: 'win-hs', name: n.winHs, kind: 'headset', connected: true },
          { id: 'win-tv', name: n.winTv, kind: 'hdmi', connected: false },
        ],
        defaultOutputId: 'win-spk',
        volume: 45,
        muted: false,
        micMuted: false,
        apps: [
          { id: 'steam', name: 'Steam', kind: 'app' },
          { id: 'discord', name: 'Discord', kind: 'app' },
          { id: 'ytmusic', name: 'YouTube Music', kind: 'url' },
        ],
        canSwitchOutput: true,
        checkedAt: t,
      },
      [DEMO.mac]: {
        outputs: [
          { id: 'mac-spk', name: n.macSpk, kind: 'speaker', connected: true },
          { id: 'mac-hs', name: n.macHs, kind: 'headset', connected: true },
        ],
        defaultOutputId: 'mac-spk',
        volume: 40,
        muted: false,
        micMuted: true,
        apps: [
          { id: 'arc', name: 'Arc', kind: 'app' },
          { id: 'slack', name: 'Slack', kind: 'app' },
        ],
        canSwitchOutput: true,
        checkedAt: t,
      },
    };
    const light = (on: boolean, brightness: number, color: string | null): DemoLight => ({
      on, brightness, color, reachable: true, checkedAt: t, powered: true,
    });
    this.lightStates = {
      'l-desk': light(true, 70, '#FFD9A0'),
      'l-shelf': light(true, 60, null),
      'l-monitor': light(false, 40, '#6EA8FF'),
      'l-ceiling': light(true, 80, '#FFFFFF'),
    };
  }

  /** 데모의 초기 데이터. 무료 한도(프리셋 2개)에 맞춰 두 개만 넣는다. */
  seed(locale: Locale = 'ko'): Snapshot {
    const n = NAMES[locale];
    const computer = (id: string, name: string, platform: Computer['platform'], pub: string, ip: string): Computer => ({
      id, name, platform, pubkey: pub.repeat(64), ips: [ip], port: 47811, pairedAt: this.now(),
    });
    return {
      schemaVersion: SCHEMA_VERSION,
      automations: [],
      computers: [computer(DEMO.win, n.win, 'windows', 'a', '192.168.0.12'), computer(DEMO.mac, n.mac, 'macos', 'b', '192.168.0.15')],
      lights: this.lights(locale),
      groups: [
        { id: 'g-desk', name: n.gDesk, lightIds: ['l-desk', 'l-shelf', 'l-monitor'] },
        { id: 'g-room', name: n.gRoom, lightIds: ['l-desk', 'l-shelf', 'l-monitor', 'l-ceiling'] },
      ],
      bridges: [{ id: DEMO.bridge, name: 'Hue Bridge', ip: '192.168.0.2' }],
      presets: [
        {
          id: 'p-game', name: n.game, icon: 'gamepad-2', page: 0, order: 0, favoriteOn: [DEMO.win], updatedAt: this.now(),
          steps: [
            { id: 's1', requiresPrevious: false, action: { type: 'audio.setOutput', computerId: DEMO.win, outputId: 'win-hs', outputName: n.winHs } },
            { id: 's2', requiresPrevious: true, action: { type: 'app.launch', computerId: DEMO.win, appId: 'steam', appName: 'Steam' } },
            { id: 's3', requiresPrevious: false, action: { type: 'light.set', target: { kind: 'group', id: 'g-desk' }, patch: { on: true, brightness: 30, color: '#F59E0B' } } },
          ],
        },
        {
          id: 'p-work', name: n.work, icon: 'briefcase', page: 0, order: 1, favoriteOn: [DEMO.mac], updatedAt: this.now(),
          steps: [
            { id: 's1', requiresPrevious: false, action: { type: 'audio.setVolume', computerId: DEMO.mac, volume: 25 } },
            { id: 's2', requiresPrevious: false, action: { type: 'app.launch', computerId: DEMO.mac, appId: 'arc', appName: 'Arc' } },
            { id: 's3', requiresPrevious: false, action: { type: 'light.set', target: { kind: 'group', id: 'g-desk' }, patch: { on: true, brightness: 80, color: '#FFFFFF' } } },
          ],
        },
      ],
      runs: [],
      settings: { locale, bleHostPhoneId: DEMO.phone, pages: [n.home], selectedComputerId: DEMO.win },
    };
  }

  lights(locale: Locale = 'ko'): Light[] {
    const n = NAMES[locale];
    const ble = (id: string, name: string, color: boolean, model: string): Light => ({
      id, name, transport: 'ble', remoteId: `ble-${id}`, model, caps: { brightness: true, color }, hostPhoneId: DEMO.phone,
    });
    const hue = (id: string, name: string, mac: string): Light => ({
      id, name, transport: 'bridge', remoteId: `hue-${id}`, bridgeId: DEMO.bridge, uniqueId: mac, model: 'LCA001',
      caps: { brightness: true, color: true },
    });
    return [
      ble('l-desk', n.desk, true, 'LCA006'),
      ble('l-shelf', n.shelf, false, 'LWA001'),
      hue('l-monitor', n.monitor, '00:17:88:01:0a:01'),
      hue('l-ceiling', n.ceiling, '00:17:88:01:0a:02'),
    ];
  }

  scenes(locale: Locale = 'ko') {
    return [{ id: DEMO.scene, name: NAMES[locale].movie }];
  }

  // ── 상황 설정 ──────────────────────────────────────────────────────────

  situation() {
    return {
      asleep: { ...this.asleep },
      headsetConnected: this.pcs[DEMO.win]!.outputs.find((o) => o.id === 'win-hs')!.connected,
      phoneBleReady: this.phoneBleReady,
      lightPowered: Object.fromEntries(Object.entries(this.lightStates).map(([id, s]) => [id, s.powered])),
      volume: { [DEMO.win]: this.pcs[DEMO.win]!.volume, [DEMO.mac]: this.pcs[DEMO.mac]!.volume },
    };
  }

  setAsleep(computerId: string, asleep: boolean): void {
    this.asleep[computerId] = asleep;
    this.notify('computer', computerId);
  }

  /** 헤드셋을 빼거나 다시 연결한다. 기본 출력이던 장치를 빼면 OS처럼 다른 연결된 장치로 넘어간다. */
  setOutputConnected(computerId: string, outputId: string, connected: boolean): void {
    const pc = this.pcs[computerId]!;
    pc.outputs = pc.outputs.map((o) => (o.id === outputId ? { ...o, connected } : o));
    if (!connected && pc.defaultOutputId === outputId) pc.defaultOutputId = pc.outputs.find((o) => o.connected)?.id ?? null;
    this.notify('computer', computerId);
  }

  setPhoneBleReady(ready: boolean): void {
    this.phoneBleReady = ready;
    for (const l of this.lights()) if (l.transport === 'ble') this.notify('light', l.id);
  }

  setLightPowered(lightId: string, powered: boolean): void {
    this.lightStates[lightId]!.powered = powered;
    this.notify('light', lightId);
  }

  /** 사용자가 PC에서 직접 볼륨을 바꾼 상황 */
  externalVolume(computerId: string, volume: number): void {
    this.pcs[computerId]!.volume = volume;
    this.notify('computer', computerId);
  }

  onChange(fn: (change: { kind: 'computer' | 'light'; id: string }) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private notify(kind: 'computer' | 'light', id: string): void {
    for (const fn of this.listeners) fn({ kind, id });
  }

  // ── 포트 ───────────────────────────────────────────────────────────────

  private delay(): Promise<void> {
    return this.latencyMs > 0 ? new Promise((r) => setTimeout(r, this.latencyMs)) : Promise.resolve();
  }

  /** 같은 op가 다시 오면 실행하지 않는다. */
  private once(op: string, target: string, method: string, value: unknown, apply: () => void): void {
    if (this.ops.has(op)) return;
    this.ops.add(op);
    this.calls.push({ target, method, value, op });
    apply();
  }

  private pc(id: string): ComputerState {
    const pc = this.pcs[id];
    if (!pc || this.asleep[id]) throw new PortError('disconnected', 'asleep');
    return pc;
  }

  computerPort(): ComputerPort {
    const act = async (id: string, method: string, value: unknown, op: string, apply: (pc: ComputerState) => void) => {
      await this.delay();
      const pc = this.pc(id);
      this.once(op, id, method, value, () => apply(pc));
    };
    return {
      getState: async (id) => {
        await this.delay();
        return { ...this.pc(id), checkedAt: this.now() };
      },
      setOutput: async (id, outputId, op) => {
        if (!this.pc(id).outputs.find((o) => o.id === outputId)?.connected) throw new PortError('output_unavailable');
        await act(id, 'setOutput', outputId, op, (pc) => (pc.defaultOutputId = outputId));
      },
      setVolume: (id, volume, op) => act(id, 'setVolume', volume, op, (pc) => (pc.volume = volume)),
      setMute: (id, muted, op) => act(id, 'setMute', muted, op, (pc) => (pc.muted = muted)),
      setMicMute: (id, muted, op) => act(id, 'setMicMute', muted, op, (pc) => (pc.micMuted = muted)),
      launchApp: async (id, appId, op) => {
        const app = this.pc(id).apps.find((a) => a.id === appId);
        if (!app) throw new PortError('not_allowed', 'not_allowed');
        await act(id, 'launchApp', appId, op, () => {});
        // 앱은 프로세스를 확인할 수 있고, URL은 브라우저에 넘긴 것까지만 안다.
        return { verified: app.kind === 'app' };
      },
    };
  }

  /**
   * surface='desktop': BLE 조명은 폰을 거친다. 폰이 받을 상태가 아니면 `phone_required`로 즉시 실패한다.
   * 요청을 쌓아 두었다가 나중에 실행하지 않는다.
   */
  lightPort(surface: 'mobile' | 'desktop'): LightPort {
    const reach = (light: Light): DemoLight => {
      const s = this.lightStates[light.id];
      if (!s) throw new PortError('disconnected', 'light_unreachable');
      if (light.transport === 'ble' && !this.phoneBleReady) {
        throw new PortError('disconnected', surface === 'desktop' ? 'phone_required' : 'light_unreachable');
      }
      return s;
    };
    return {
      getState: async (light) => {
        await this.delay();
        const s = reach(light);
        return { on: s.powered && s.on, brightness: s.brightness, color: s.color, reachable: s.powered, checkedAt: this.now() };
      },
      set: async (light, patch: LightPatch, op) => {
        await this.delay();
        const s = reach(light);
        if (!s.powered) throw new PortError('disconnected', 'light_unreachable');
        this.once(op, light.id, 'set', patch, () => {
          if (patch.on !== undefined) s.on = patch.on;
          if (patch.brightness !== undefined && light.caps.brightness) s.brightness = patch.brightness;
          if (patch.color !== undefined && light.caps.color) s.color = patch.color.toUpperCase();
          this.notify('light', light.id);
        });
      },
      recallScene: async (bridgeId, sceneId, op) => {
        await this.delay();
        if (bridgeId !== DEMO.bridge || sceneId !== DEMO.scene) throw new PortError('disconnected', 'bridge_unlinked');
        this.once(op, bridgeId, 'recallScene', sceneId, () => {
          for (const l of this.lights()) {
            const s = this.lightStates[l.id]!;
            if (l.transport === 'bridge' && s.powered) Object.assign(s, { on: true, brightness: 20, color: '#FF8A3D' });
          }
          this.notify('light', 'l-monitor');
          this.notify('light', 'l-ceiling');
        });
      },
    };
  }
}
