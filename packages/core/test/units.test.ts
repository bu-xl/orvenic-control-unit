import type { Bridge, FavoritesBundle, Light } from '@orvenic/protocol';
import { describe, expect, it } from 'vitest';
import {
  actionLabel,
  App,
  canAddComputer,
  canAddPage,
  canCreatePreset,
  canShowAd,
  compareLights,
  createLogger,
  DEMO,
  DemoWorld,
  effectiveTier,
  groupSummary,
  hexToXy,
  hueConfig,
  HueError,
  hueLightPort,
  hueLights,
  inWindow,
  hueLink,
  maskSecrets,
  memoryStore,
  mergeLights,
  NO_ENTITLEMENT,
  presetLimit,
  REWARDED_SLOT_MS,
  SUBSCRIPTION_GRACE_MS,
  t,
  xyToHex,
  type HueHttp,
  type Screen,
} from '../src';

const DAY = 24 * 60 * 60 * 1000;

function demoApp(opts: { now?: () => number; push?: (id: string) => Promise<void>; storage?: ReturnType<typeof memoryStore> } = {}) {
  const world = new DemoWorld();
  let n = 0;
  const storage = opts.storage ?? memoryStore();
  const app = new App({
    surface: 'mobile',
    computers: world.computerPort(),
    lights: world.lightPort('mobile'),
    storage,
    defaultLocale: 'ko',
    seed: () => world.seed(),
    now: opts.now,
    newId: () => `id${++n}`,
    pushFavorites: opts.push ? (id) => opts.push!(id) : undefined,
  });
  return { world, app, storage };
}

describe('요금제 한도', () => {
  it('무료는 프리셋 2개, 보상 슬롯이 켜진 24시간 동안만 3개', () => {
    expect(presetLimit(NO_ENTITLEMENT, 0)).toBe(2);
    expect(canCreatePreset(NO_ENTITLEMENT, 0, 1)).toEqual({ ok: true });
    expect(canCreatePreset(NO_ENTITLEMENT, 0, 2)).toEqual({ ok: false, reason: 'preset_limit', limit: 2 });
    const rewarded = { ...NO_ENTITLEMENT, rewardedSlotUntil: REWARDED_SLOT_MS };
    expect(canCreatePreset(rewarded, REWARDED_SLOT_MS - 1, 2)).toEqual({ ok: true });
    expect(canCreatePreset(rewarded, REWARDED_SLOT_MS, 2)).toMatchObject({ ok: false, limit: 2 });
  });

  it('무료는 Windows 1대 + Mac 1대, 페이지 1개. Pro는 제한이 없다', () => {
    const win = [{ platform: 'windows' as const }];
    expect(canAddComputer(NO_ENTITLEMENT, 0, win, 'macos')).toEqual({ ok: true });
    expect(canAddComputer(NO_ENTITLEMENT, 0, win, 'windows')).toMatchObject({ ok: false, reason: 'computer_limit' });
    expect(canAddPage(NO_ENTITLEMENT, 0, 1)).toMatchObject({ ok: false, reason: 'page_limit' });
    const pro = { ...NO_ENTITLEMENT, lifetime: true };
    expect(canAddComputer(pro, 0, [...win, ...win, ...win], 'windows')).toEqual({ ok: true });
    expect(canCreatePreset(pro, 0, 500)).toEqual({ ok: true });
    expect(canAddPage(pro, 0, 9)).toEqual({ ok: true });
  });

  it('구독은 만료 뒤 3일 유예 후 내려가고, 평생권이 있으면 Pro로 남는다', () => {
    const sub = { ...NO_ENTITLEMENT, subscription: { expiresAt: 10 * DAY } };
    expect(effectiveTier(sub, 10 * DAY - 1)).toBe('cloud');
    expect(effectiveTier(sub, 10 * DAY + SUBSCRIPTION_GRACE_MS - 1)).toBe('cloud');
    expect(effectiveTier(sub, 10 * DAY + SUBSCRIPTION_GRACE_MS)).toBe('free');
    expect(effectiveTier({ ...sub, lifetime: true }, 99 * DAY)).toBe('pro');
  });

  it('한도에 걸리면 요금제 시트가 열리고, 한도를 넘은 뒤에도 이미 만든 프리셋은 실행된다', async () => {
    let now = 1000;
    const { app } = demoApp({ now: () => now });
    await app.init(); // 데모 시드: 프리셋 2개
    expect(app.startDraft()).toEqual({ ok: false, reason: 'preset_limit', limit: 2 });
    expect(app.getState().sheet).toEqual({ kind: 'paywall', reason: 'preset_limit' });
    expect(app.getState().draft).toBeNull();
    expect(app.duplicatePreset('p-game')).toMatchObject({ ok: false });
    app.closeSheet();

    app.grantRewardedSlot(); // 보상형 광고 시청 완료
    expect(app.startDraft()).toEqual({ ok: true });
    app.updateDraft({ name: '야간' });
    app.addStep({ type: 'audio.setVolume', computerId: DEMO.win, volume: 10 });
    expect(app.saveDraft()).toEqual({ ok: true });
    expect(app.getState().data.presets).toHaveLength(3);

    now += REWARDED_SLOT_MS + 1; // 24시간 뒤
    expect(app.startDraft()).toMatchObject({ ok: false, reason: 'preset_limit' });
    app.closeSheet();
    const third = app.getState().data.presets[2]!;
    expect((await app.runPreset(third.id))!.status).toBe('done'); // 실행은 막지 않는다
    expect(app.startDraft(third.id)).toEqual({ ok: true }); // 편집·삭제도 가능
    app.deletePreset(third.id);
    expect(app.getState().data.presets).toHaveLength(2);
  });

  it('무료 사용자의 두 번째 Windows PC 추가는 막히고 Mac은 추가된다', async () => {
    const { app, world } = demoApp();
    await app.init();
    app.removeComputer(DEMO.mac);
    const [win, mac] = world.seed().computers;
    expect(app.addComputer({ ...win!, id: 'another-win' })).toMatchObject({ ok: false, reason: 'computer_limit' });
    expect(app.addComputer(mac!)).toEqual({ ok: true });
    expect(app.addComputer({ ...win!, ips: ['10.0.0.9'] })).toEqual({ ok: true }); // 같은 PC 재페어링은 주소 갱신
    expect(app.getState().data.computers.find((c) => c.id === DEMO.win)!.ips).toEqual(['10.0.0.9']);
  });
});

describe('광고 정책', () => {
  const base = { tier: 'free' as const, surface: 'mobile' as const, userInitiated: false, runActive: false };
  const screens: Screen[] = ['launch', 'home', 'computers', 'lights', 'editor', 'pairing', 'settings', 'history', 'paywall'];

  it('배너는 무료 사용자의 설정·실행 기록 화면에만 뜬다', () => {
    expect(screens.filter((screen) => canShowAd({ ...base, kind: 'banner', screen }))).toEqual(['settings', 'history']);
    for (const tier of ['pro', 'cloud'] as const) {
      expect(screens.some((screen) => canShowAd({ ...base, tier, kind: 'banner', screen }))).toBe(false);
    }
  });

  it('보상형은 사용자가 직접 눌렀을 때만, 홈·조작·QR·시작 화면에서는 절대 뜨지 않는다', () => {
    expect(screens.some((screen) => canShowAd({ ...base, kind: 'rewarded', screen }))).toBe(false);
    const allowed = screens.filter((screen) => canShowAd({ ...base, kind: 'rewarded', screen, userInitiated: true }));
    expect(allowed).toEqual(['editor', 'settings', 'paywall']);
  });

  it('프리셋 실행 중과 데스크톱에서는 어떤 광고도 없다', () => {
    for (const kind of ['banner', 'rewarded'] as const) {
      for (const screen of screens) {
        expect(canShowAd({ ...base, kind, screen, userInitiated: true, runActive: true })).toBe(false);
        expect(canShowAd({ ...base, kind, screen, userInitiated: true, surface: 'desktop' })).toBe(false);
      }
    }
  });
});

describe('로그 마스킹', () => {
  it('페어링 키·Bridge 키·토큰·복구 코드를 가리고 일반 문구는 남긴다', () => {
    const nonce = 'ab'.repeat(32);
    const lines: string[] = [];
    const log = createLogger((_, line) => lines.push(line));
    log.info('paired', { phoneId: 'phone-1', nonce, pubkey: 'cd'.repeat(32) });
    log.warn(`hue link ok username=Xk9vLw2QmT7pRz4sYb8nHd3cGf6jKa1eUo5iVt0W clientkey=${'EF'.repeat(16)}`);
    log.error(new Error(`relay rejected Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.${'x'.repeat(40)}.sig`));
    log.info('recovery 0A1B-2C3D-4E5F-6G7H-8J9K-0M1N-2P3Q-4R5S-6T7V-8W9X-0Y1Z-2A3B-4C5D');
    const all = lines.join('\n');
    expect(all).not.toContain(nonce);
    expect(all).not.toContain('cd'.repeat(32));
    expect(all).not.toContain('Xk9vLw2QmT7pRz4sYb8nHd3cGf6jKa1eUo5iVt0W');
    expect(all).not.toContain('EF'.repeat(16));
    expect(all).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(all).not.toContain('0A1B-2C3D');
    expect(all).toContain('phone-1');
    expect(maskSecrets('volume=30 output=win-hs 연결 안 됨')).toBe('volume=30 output=win-hs 연결 안 됨');
  });
});

describe('조명 중복과 그룹 상태', () => {
  const ble: Light = { id: 'a', name: '책상 조명', transport: 'ble', remoteId: 'ble-1', model: 'LCA006', caps: { brightness: true, color: true } };
  const hue: Light = { id: 'b', name: '책상 조명', transport: 'bridge', remoteId: 'hue-1', bridgeId: 'br', model: 'LCA006', caps: { brightness: true, color: true } };

  it('고유 식별자가 같으면 같은 조명, 이름만 같으면 사용자 확인, 그 외는 다른 조명', () => {
    expect(compareLights({ ...ble, uniqueId: '00:17:88:AA' }, { ...hue, uniqueId: '00-17-88-aa' })).toBe('same');
    expect(compareLights({ ...ble, uniqueId: '1' }, { ...hue, uniqueId: '2' })).toBe('different');
    expect(compareLights(ble, hue)).toBe('ask');
    expect(compareLights(ble, { ...hue, model: 'LWA001' })).toBe('different');
    expect(compareLights(ble, { ...hue, name: '천장 조명' })).toBe('different');
  });

  it('확신이 없으면 묻고, 같은 조명으로 답하면 합쳐져 다시 검색돼도 추가되지 않는다', async () => {
    const { app } = demoApp();
    await app.init();
    const incoming: Light = { ...hue, id: 'hue:new', name: '책상 조명', model: 'LCA006' };
    expect(app.addLight(incoming)).toBe('ask');
    const sheet = app.getState().sheet;
    expect(sheet).toMatchObject({ kind: 'duplicate', candidates: [{ id: 'l-desk' }] });
    expect(app.getState().data.lights).toHaveLength(4); // 답하기 전에는 추가하지 않는다
    app.resolveDuplicate('l-desk');
    expect(app.getState().data.lights).toHaveLength(4);
    expect(app.getState().data.lights.find((l) => l.id === 'l-desk')!.aliases).toEqual(['hue-1']);
    expect(app.addLight(incoming)).toBe('merged');

    const other: Light = { ...hue, id: 'hue:other', remoteId: 'hue-2', name: '선반 조명', model: undefined };
    expect(app.addLight(other)).toBe('ask');
    app.resolveDuplicate(null); // 다른 조명
    expect(app.getState().data.lights.map((l) => l.id)).toContain('hue:other');
  });

  it('합치면 그룹과 프리셋이 대표 조명을 가리킨다', () => {
    const data = {
      lights: [ble, hue],
      groups: [{ id: 'g', name: '책상', lightIds: ['a', 'b'] }],
      presets: [
        {
          id: 'p', name: 'p', icon: 'x', page: 0, order: 0, favoriteOn: [], updatedAt: 0,
          steps: [{ id: 's', requiresPrevious: false, action: { type: 'light.set' as const, target: { kind: 'light' as const, id: 'b' }, patch: { on: true } } }],
        },
      ],
    };
    const merged = mergeLights(data, 'a', hue);
    expect(merged.lights.map((l) => l.id)).toEqual(['a']);
    expect(merged.groups[0]!.lightIds).toEqual(['a']);
    expect(merged.presets[0]!.steps[0]!.action).toMatchObject({ target: { id: 'a' } });
  });

  it('하나라도 상태를 모르면 `상태 미확인`으로 표시한다', () => {
    const group = { id: 'g', name: 'g', lightIds: ['a', 'b'] };
    const on = { on: true, brightness: 50, color: null, reachable: true, checkedAt: 0 };
    expect(groupSummary(group, { a: on, b: on })).toBe('all_on');
    expect(groupSummary(group, { a: on, b: { ...on, on: false } })).toBe('some_on');
    expect(groupSummary(group, { a: { ...on, on: false }, b: { ...on, on: false } })).toBe('all_off');
    expect(groupSummary(group, { a: on, b: undefined })).toBe('unknown');
    expect(groupSummary(group, { a: on, b: { ...on, reachable: false } })).toBe('unknown');
  });
});

describe('Hue Bridge 클라이언트', () => {
  const bridge: Bridge = { id: 'ecb5fa000001', name: 'Hue Bridge', ip: '192.168.0.2' };
  /** CLIP v2 응답 모양을 흉내 낸 가짜 Bridge */
  function fakeBridge(opts: { linkPressed?: boolean; key?: string } = {}) {
    const key = opts.key ?? 'app-key-1';
    const puts: { path: string; body: unknown }[] = [];
    const data: Record<string, unknown[]> = {
      light: [
        { id: 'l1', owner: { rid: 'd1' }, metadata: { name: '모니터 뒤' }, on: { on: true }, dimming: { brightness: 42.4 }, color: { xy: { x: 0.3127, y: 0.329 } } },
        { id: 'l2', owner: { rid: 'd2' }, metadata: { name: '복도' }, on: { on: false }, dimming: { brightness: 10 } },
      ],
      zigbee_connectivity: [
        { id: 'z1', owner: { rid: 'd1' }, status: 'connected', mac_address: '00:17:88:01:0a:01' },
        { id: 'z2', owner: { rid: 'd2' }, status: 'connectivity_issue', mac_address: '00:17:88:01:0a:02' },
      ],
      device: [{ id: 'd1', product_data: { model_id: 'LCA001' } }, { id: 'd2', product_data: { model_id: 'LWA001' } }],
      scene: [{ id: 'sc1', metadata: { name: '영화' } }],
    };
    const http: HueHttp = async (req) => {
      if (req.path === '/api/0/config') return { status: 200, body: { bridgeid: 'ECB5FA000001', name: 'Hue Bridge' } };
      if (req.path === '/api') {
        return { status: 200, body: opts.linkPressed ? [{ success: { username: key, clientkey: 'ck' } }] : [{ error: { type: 101, description: 'link button not pressed' } }] };
      }
      if (req.appKey !== key) return { status: 403, body: { errors: [{ description: 'unauthorized' }] } };
      const [, kind, id] = req.path.match(/^\/clip\/v2\/resource\/(\w+)(?:\/(.+))?$/) ?? [];
      if (req.method === 'PUT') {
        puts.push({ path: req.path, body: req.body });
        return { status: 200, body: { data: [{ rid: id }], errors: [] } };
      }
      const list = data[kind ?? ''] ?? [];
      return { status: 200, body: { errors: [], data: id ? list.filter((r) => (r as { id: string }).id === id) : list } };
    };
    return { http, puts };
  }

  it('링크 버튼을 누르기 전에는 연결되지 않는다', async () => {
    await expect(hueLink(fakeBridge().http, bridge, 'MacBook')).rejects.toEqual(new HueError('link_button'));
    expect(await hueLink(fakeBridge({ linkPressed: true }).http, bridge, 'MacBook')).toBe('app-key-1');
    expect(await hueConfig(fakeBridge().http, bridge)).toEqual({ bridgeId: 'ecb5fa000001', name: 'Hue Bridge' });
  });

  it('조명의 기능·고유 식별자·도달 여부를 읽는다', async () => {
    const lights = await hueLights(fakeBridge().http, bridge, 'app-key-1', 5);
    expect(lights[0]).toMatchObject({
      light: { id: 'hue:ecb5fa000001:l1', remoteId: 'l1', transport: 'bridge', uniqueId: '00:17:88:01:0a:01', model: 'LCA001', caps: { brightness: true, color: true } },
      state: { on: true, brightness: 42, reachable: true, checkedAt: 5 },
    });
    expect(lights[1]).toMatchObject({ light: { caps: { color: false } }, state: { on: false, reachable: false, color: null } });
  });

  it('포트는 CLIP v2 형식으로 요청하고, 승인이 풀렸으면 bridge_unlinked로 알린다', async () => {
    const { http, puts } = fakeBridge();
    const light: Light = { id: 'x', name: 'x', transport: 'bridge', remoteId: 'l1', bridgeId: bridge.id, caps: { brightness: true, color: true } };
    const port = hueLightPort(http, () => bridge, async () => 'app-key-1', () => 1);
    await port.set(light, { on: true, brightness: 30, color: '#FFFFFF' }, 'op');
    await port.recallScene(bridge.id, 'sc1', 'op2');
    expect(puts).toEqual([
      { path: '/clip/v2/resource/light/l1', body: { on: { on: true }, dimming: { brightness: 30 }, color: { xy: hexToXy('#FFFFFF') } } },
      { path: '/clip/v2/resource/scene/sc1', body: { recall: { action: 'active' } } },
    ]);
    expect(await port.getState(light)).toMatchObject({ on: true, reachable: true });

    const stale = hueLightPort(http, () => bridge, async () => 'old-key', () => 1);
    await expect(stale.getState(light)).rejects.toMatchObject({ code: 'disconnected', reason: 'bridge_unlinked' });
    const unlinked = hueLightPort(http, () => bridge, async () => null, () => 1);
    await expect(unlinked.set(light, { on: true }, 'op')).rejects.toMatchObject({ reason: 'bridge_unlinked' });
    const down = hueLightPort(async () => { throw new Error('ECONNREFUSED'); }, () => bridge, async () => 'k', () => 1);
    await expect(down.getState(light)).rejects.toMatchObject({ code: 'disconnected', reason: 'light_unreachable' });
  });

  it('색 변환은 원색을 왕복해도 같은 계열로 돌아온다', () => {
    expect(hexToXy('#FFFFFF')).toEqual({ x: 0.3127, y: 0.329 });
    for (const hex of ['#FF0000', '#00FF00', '#0000FF', '#FFFFFF']) {
      const { x, y } = hexToXy(hex);
      expect(xyToHex(x, y)).toBe(hex);
    }
  });
});

describe('저장과 즐겨찾기 전달', () => {
  it('저장한 프리셋과 실행 기록이 다시 열었을 때 그대로다', async () => {
    const first = demoApp();
    await first.app.init();
    await first.app.runPreset('p-work');
    first.app.movePreset('p-work', -1);
    const second = demoApp({ storage: first.storage });
    await second.app.init();
    expect(second.app.getState().data.presets.find((p) => p.id === 'p-work')!.order).toBe(0);
    expect(second.app.getState().data.runs).toHaveLength(1);
    expect(second.app.getState().lastRunId).toBe(first.app.getState().lastRunId);
  });

  it('더 새 버전이거나 깨진 데이터는 오류로 알리고 덮어쓰지 않는다', async () => {
    for (const [raw, code] of [
      [JSON.stringify({ schemaVersion: 99, presets: [] }), 'newer_version'],
      [JSON.stringify({ schemaVersion: 1, presets: 'oops' }), 'corrupt'],
      ['{not json', 'corrupt'],
    ] as const) {
      const storage = memoryStore({ snapshot: raw });
      const { app } = demoApp({ storage });
      await app.init();
      expect(app.getState().loadError).toBe(code);
      app.setLocale('en'); // 저장을 일으키는 동작
      app.renameComputer(DEMO.win, 'x');
      await Promise.resolve();
      expect(storage.data.snapshot).toBe(raw);
    }
  });

  it('즐겨찾기 전달이 실패하면 대기로 남고, 그 컴퓨터가 다시 연결되면 다시 보낸다', async () => {
    let online = false;
    const sent: string[] = [];
    const { app, world } = demoApp({
      push: async (id) => {
        if (!online) throw new Error('offline');
        sent.push(id);
      },
    });
    await app.init();
    world.setAsleep(DEMO.win, true);
    app.toggleFavorite('p-work', DEMO.win);
    await Promise.resolve();
    await Promise.resolve();
    expect(app.getState().favoritesSync[DEMO.win]).toBe('pending');
    online = true;
    world.setAsleep(DEMO.win, false);
    await app.refreshComputer(DEMO.win);
    await Promise.resolve();
    expect(sent).toEqual([DEMO.win]);
    expect(app.getState().favoritesSync[DEMO.win]).toBe('synced');
  });

  it('백업 가져오기는 형식이 틀리면 거부하고 기존 데이터를 지킨다', async () => {
    const { app } = demoApp();
    await app.init();
    const backup = app.exportData();
    expect(backup.runs).toEqual([]);
    expect(() => app.importData({ schemaVersion: 1, presets: [{ steps: [{ action: { type: 'shell.exec' } }] }] })).toThrow();
    expect(app.getState().data.presets).toHaveLength(2);
    app.deletePreset('p-game');
    app.importData(backup);
    expect(app.getState().data.presets).toHaveLength(2);
  });
});

describe('문구', () => {
  it('실행 항목 제목을 두 언어로 만든다', () => {
    expect(actionLabel('ko', 'audio.setOutput', '무선 헤드셋')).toBe('출력 전환 · 무선 헤드셋');
    expect(actionLabel('ko', 'mic.setMute', 'on')).toBe('마이크 음소거');
    expect(actionLabel('ko', 'light.set', 'off')).toBe('조명 끄기');
    expect(actionLabel('en', 'light.set', '30% · #F59E0B')).toBe('Light 30% · #F59E0B');
    expect(t('ko', 'paywall.limit.preset_limit', { limit: 2 })).toBe('무료는 프리셋을 2개까지 만들 수 있어요');
    expect(t('en', 'reason.phone_required')).toBe('Open the phone app to connect the lights');
  });
});

describe('조명 등록 → PC 전달', () => {
  it('폰에서 조명을 등록·이름 변경·삭제하면 연결된 모든 PC에 목록을 보낸다', async () => {
    const pushed: string[] = [];
    const { app } = demoApp({ push: async (id) => void pushed.push(id) });
    await app.init();
    const pcs = app.getState().data.computers.map((c) => c.id);
    expect(pcs.length).toBeGreaterThan(0);
    const light: Light = { id: 'new-l', name: '침대 조명', transport: 'ble', remoteId: 'ble-new', model: 'LCA006', caps: { brightness: true, color: true } };
    expect(app.addLight(light)).toBe('added');
    await Promise.resolve();
    expect(new Set(pushed)).toEqual(new Set(pcs));
    pushed.length = 0;
    app.renameLight('new-l', '침대 옆 조명');
    app.removeLight('new-l');
    await Promise.resolve();
    expect(pushed.length).toBeGreaterThanOrEqual(pcs.length);
  });
});

describe('밝기 바', () => {
  it('보낸 직후 조명이 예전 값을 돌려줘도 화면은 보낸 값(100%)을 보여 준다', async () => {
    const world = new DemoWorld();
    const real = world.lightPort('mobile');
    let stale = false;
    const app = new App({
      surface: 'mobile',
      computers: world.computerPort(),
      lights: { ...real, getState: async (l) => ({ ...(await real.getState(l)), ...(stale ? { brightness: 45 } : {}) }) },
      storage: memoryStore(),
      defaultLocale: 'ko',
      seed: () => world.seed(),
    });
    await app.init();
    await app.refreshAll();
    const light = app.getState().data.lights.find((l) => l.caps.brightness && app.getState().lightStates[l.id]?.reachable);
    expect(light).toBeDefined();
    stale = true;
    await app.setLight({ kind: 'light', id: light!.id }, { on: true, brightness: 100 });
    expect(app.getState().lightStates[light!.id]?.brightness).toBe(100);
  });
});

describe('자동화', () => {
  const at = (h: number, m = 0) => new Date(2026, 11, 8, h, m);

  it('시간대: 낮 구간, 자정을 넘는 구간, 하루 종일', () => {
    expect(inWindow({ from: '18:00', to: '23:00' }, at(19))).toBe(true);
    expect(inWindow({ from: '18:00', to: '23:00' }, at(23))).toBe(false);
    expect(inWindow({ from: '22:00', to: '02:00' }, at(1, 30))).toBe(true);
    expect(inWindow({ from: '22:00', to: '02:00' }, at(12))).toBe(false);
    expect(inWindow(null, at(3))).toBe(true);
  });

  it('PC가 앱 재생을 알리면 맞는 자동화의 프리셋만 실행하고, 그 프리셋은 즐겨찾기가 아니어도 PC로 보낸다', async () => {
    const bundles: [string, FavoritesBundle][] = [];
    const world = new DemoWorld();
    const app = new App({
      surface: 'mobile',
      computers: world.computerPort(),
      lights: world.lightPort('mobile'),
      storage: memoryStore(),
      defaultLocale: 'ko',
      seed: () => world.seed(),
      pushFavorites: async (id, bundle) => void bundles.push([id, bundle]),
    });
    await app.init();
    const pc = app.getState().data.computers[0]!;
    const preset = app.getState().data.presets[0]!;
    app.saveAutomation({ id: 'auto1', enabled: true, computerId: pc.id, appId: 'netflix', on: 'play', window: null, presetId: preset.id });
    await Promise.resolve();
    const sent = bundles.filter(([id]) => id === pc.id).at(-1)![1];
    expect(bundles.filter(([id]) => id !== pc.id).every(([, b]) => b.automations.length === 0)).toBe(true);
    expect(sent.automations.map((a) => a.id)).toEqual(['auto1']);
    expect(sent.presets.some((p) => p.id === preset.id)).toBe(true);

    const ran: string[] = [];
    // 실행 자체는 엔진 테스트가 본다. 여기서는 어떤 프리셋이 불렸는지만 본다.
    app.runPreset = async (id) => {
      ran.push(id);
      return null;
    };
    await app.handleAppSignal(pc.id, 'netflix', 'pause');
    await app.handleAppSignal('other-pc', 'netflix', 'play');
    expect(ran).toEqual([]);
    await app.handleAppSignal(pc.id, 'netflix', 'play');
    expect(ran).toEqual([preset.id]);

    app.deletePreset(preset.id);
    expect(app.getState().data.automations).toEqual([]);
  });
});
