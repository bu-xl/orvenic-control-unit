/**
 * PRD "출시 전 필수 통과 시나리오" 6종.
 * 가상 집(DemoWorld)에 실제 앱 스토어와 실행 엔진을 붙여 검증한다. world.calls 는 가상 기기가
 * 실제로 수행한 명령 목록이므로, 중복 실행 여부는 이 목록의 개수로 판정한다.
 */
import type { FavoritesBundle, Preset, Run } from '@orvenic/protocol';
import { describe, expect, it } from 'vitest';
import { App, DEMO, DemoWorld, memoryStore, NO_ENTITLEMENT } from '../src';

const PRO = { ...NO_ENTITLEMENT, lifetime: true, source: 'demo' as const };
const tick = () => new Promise((r) => setTimeout(r, 15));

async function mobile(opts: { latencyMs?: number } = {}) {
  const world = new DemoWorld({ latencyMs: opts.latencyMs });
  let n = 0;
  const bundles: Record<string, FavoritesBundle> = {};
  const app = new App({
    surface: 'mobile',
    computers: world.computerPort(),
    lights: world.lightPort('mobile'),
    storage: memoryStore(),
    defaultLocale: 'ko',
    seed: () => world.seed(),
    initialEntitlement: PRO,
    phoneId: DEMO.phone,
    newId: () => `id${++n}`,
    pushFavorites: async (computerId, bundle) => {
      bundles[computerId] = bundle;
    },
  });
  world.onChange((c) => void (c.kind === 'computer' ? app.refreshComputer(c.id) : app.refreshLight(c.id)));
  await app.init();
  return { world, app, bundles };
}

async function desktop(world: DemoWorld, bundle: FavoritesBundle) {
  let n = 0;
  const app = new App({
    surface: 'desktop',
    computers: world.computerPort(),
    lights: world.lightPort('desktop'),
    storage: memoryStore(),
    defaultLocale: 'ko',
    localComputerId: DEMO.win,
    newId: () => `d${++n}`,
  });
  world.onChange((c) => void (c.kind === 'computer' ? app.refreshComputer(c.id) : app.refreshLight(c.id)));
  await app.init();
  app.addComputer(world.seed().computers[0]!);
  app.importFavorites(bundle);
  return app;
}

const count = (world: DemoWorld, method: string, target?: string) =>
  world.calls.filter((c) => c.method === method && (!target || c.target === target)).length;
const item = (run: Run, key: string) => run.items.find((i) => i.key === key)!;
const outputPreset = (outputId: string): Preset => ({
  id: `out-${outputId}`, name: '출력', icon: 'volume-2', page: 0, order: 9, favoriteOn: [], updatedAt: 0,
  steps: [{ id: 's1', requiresPrevious: false, action: { type: 'audio.setOutput', computerId: DEMO.win, outputId, outputName: outputId } }],
});

describe('① 세로·가로 회전 중 실행', () => {
  it('실행 중 화면이 다시 그려지고 버튼이 또 눌려도 명령은 한 번만 나간다', async () => {
    const { world, app } = await mobile({ latencyMs: 5 });
    let renders = 0;
    const unsubscribe = app.subscribe(() => renders++);
    const first = app.runPreset('p-game');
    unsubscribe(); // 회전: 화면이 내려갔다가
    app.subscribe(() => renders++); // 다시 붙는다
    const second = app.runPreset('p-game'); // 더블탭
    const third = app.runPreset('p-game'); // 회전 뒤 다시 누름
    const [a, b, c] = await Promise.all([first, second, third]);

    expect(new Set([a!.id, b!.id, c!.id]).size).toBe(1);
    expect(count(world, 'setOutput')).toBe(1);
    expect(count(world, 'launchApp')).toBe(1);
    expect(count(world, 'set')).toBe(3); // 책상 그룹 조명 3개, 각 1회
    expect(app.getState().data.runs).toHaveLength(1);
    expect(app.getState().runningPresetIds).toEqual([]);
    expect(renders).toBeGreaterThan(0);
  });

  it('통신 재시도로 같은 요청이 두 번 도착해도 앱은 한 번만 열린다', async () => {
    const world = new DemoWorld();
    const port = world.computerPort();
    await port.launchApp(DEMO.win, 'steam', 'run1:s2:1');
    await port.launchApp(DEMO.win, 'steam', 'run1:s2:1');
    expect(count(world, 'launchApp')).toBe(1);
  });

  it('편집 초안과 선택한 탭·컴퓨터는 회전과 탭 이동, 실행을 거쳐도 그대로다', async () => {
    const { app } = await mobile();
    app.selectComputer(DEMO.mac);
    app.startDraft('p-game');
    app.updateDraft({ name: '게임 (수정 중)' });
    app.addStep({ type: 'audio.setVolume', computerId: DEMO.win, volume: 20 });
    const before = app.getState().draft;

    const unsubscribe = app.subscribe(() => {});
    unsubscribe();
    app.subscribe(() => {});
    app.setTab('lights');
    await app.runPreset('p-work');
    app.setTab('home');

    expect(app.getState().draft).toEqual(before);
    expect(app.getState().draft!.steps).toHaveLength(4);
    expect(app.getState().data.settings.selectedComputerId).toBe(DEMO.mac);
    expect(app.getState().data.presets.find((p) => p.id === 'p-game')!.name).toBe('게임 시작'); // 저장 전에는 원본 그대로
  });
});

describe('② Mac·Windows 동시 연결, 한 대 절전', () => {
  it('잠든 컴퓨터의 동작만 연결 안 됨으로 남고 다른 컴퓨터와 조명은 정상 실행된다', async () => {
    const { world, app } = await mobile();
    app.startDraft();
    app.updateDraft({ name: '둘 다' });
    app.addStep({ type: 'audio.setVolume', computerId: DEMO.win, volume: 30 });
    app.addStep({ type: 'audio.setVolume', computerId: DEMO.mac, volume: 20 });
    app.addStep({ type: 'light.set', target: { kind: 'light', id: 'l-ceiling' }, patch: { on: false } });
    expect(app.saveDraft()).toEqual({ ok: true });
    const id = app.getState().data.presets.at(-1)!.id;

    world.setAsleep(DEMO.mac, true);
    const run = (await app.runPreset(id))!;
    const [win, mac, light] = run.items;
    expect(win).toMatchObject({ targetId: DEMO.win, status: 'done' });
    expect(mac).toMatchObject({ targetId: DEMO.mac, status: 'disconnected', reason: 'asleep' });
    expect(light).toMatchObject({ status: 'done' });
    expect(run.status).toBe('partial');
    expect(world.situation().volume).toEqual({ [DEMO.win]: 30, [DEMO.mac]: 40 }); // Mac 값은 그대로
    expect(app.getState().computerStates[DEMO.mac]).toMatchObject({ online: false });
    expect(app.getState().computerStates[DEMO.win]).toMatchObject({ online: true });
  });

  it('한 컴퓨터만 지정한 프리셋은 다른 컴퓨터를 건드리지 않는다', async () => {
    const { world, app } = await mobile();
    world.setAsleep(DEMO.win, true);
    const run = (await app.runPreset('p-work'))!; // Mac 전용
    expect(run.status).toBe('done');
    expect(world.calls.filter((c) => c.target === DEMO.win)).toEqual([]);
    expect(world.situation().volume[DEMO.mac]).toBe(25);
  });
});

describe('③ 스피커 / 연결된 헤드셋 / 미연결 장치', () => {
  it('연결된 장치로는 전환하고, 미연결 장치는 시도하지 않아 기존 출력이 유지되며 사유가 남는다', async () => {
    const { world, app } = await mobile();
    const defaultOutput = async () => (await world.computerPort().getState(DEMO.win)).defaultOutputId;

    const headset = await app.engine.run(outputPreset('win-hs'));
    expect(headset.items[0]).toMatchObject({ status: 'done' });
    expect(await defaultOutput()).toBe('win-hs');

    const speaker = await app.engine.run(outputPreset('win-spk'));
    expect(speaker.items[0]).toMatchObject({ status: 'done' });
    expect(await defaultOutput()).toBe('win-spk');

    const before = count(world, 'setOutput');
    const tv = await app.engine.run(outputPreset('win-tv')); // 한 번도 연결된 적 없는 HDMI
    expect(tv.items[0]).toMatchObject({ status: 'needs_check', reason: 'output_unavailable' });
    world.setOutputConnected(DEMO.win, 'win-hs', false); // 헤드셋을 뺐다
    const gone = await app.engine.run(outputPreset('win-hs'));
    expect(gone.items[0]).toMatchObject({ status: 'needs_check', reason: 'output_unavailable' });
    expect(count(world, 'setOutput')).toBe(before); // 전환 명령 자체를 보내지 않았다
    expect(await defaultOutput()).toBe('win-spk');
  });

  it('헤드셋이 없으면 선행 조건이 걸린 Steam은 열지 않고, 무관한 조명은 적용한다', async () => {
    const { world, app } = await mobile();
    world.setOutputConnected(DEMO.win, 'win-hs', false);
    const run = (await app.runPreset('p-game'))!;
    expect(item(run, 's1')).toMatchObject({ status: 'needs_check', reason: 'output_unavailable' });
    expect(item(run, 's2')).toMatchObject({ status: 'needs_check', reason: 'prerequisite_failed', attempts: 0 });
    expect(count(world, 'launchApp')).toBe(0);
    expect(item(run, 's3:l-desk').status).toBe('done');
    expect(run.status).toBe('partial');
  });

  it('PC에서 헤드셋을 빼면 폰 화면의 출력 상태가 갱신된다', async () => {
    const { world, app } = await mobile();
    await app.setOutput(DEMO.win, 'win-hs');
    expect(app.getState().computerStates[DEMO.win]!.state!.defaultOutputId).toBe('win-hs');
    world.setOutputConnected(DEMO.win, 'win-hs', false);
    await tick();
    const state = app.getState().computerStates[DEMO.win]!.state!;
    expect(state.defaultOutputId).toBe('win-spk');
    expect(state.outputs.find((o) => o.id === 'win-hs')!.connected).toBe(false);
  });
});

describe('④ Bridge 직접 제어 + 폰 BLE 중계', () => {
  it('폰이 받을 상태가 아니면 BLE 조명은 실행되지 않고, 폰이 돌아와도 자동으로 다시 실행하지 않는다', async () => {
    const { world, app, bundles } = await mobile();
    app.toggleFavorite('p-game', DEMO.win);
    app.toggleFavorite('p-game', DEMO.win); // 다시 켜서 묶음 전송
    await tick();
    const pc = await desktop(world, bundles[DEMO.win]!);
    expect(pc.getState().data.presets.map((p) => p.id)).toEqual(['p-game']);

    world.setPhoneBleReady(false);
    const run = (await pc.runPreset('p-game'))!;
    expect(item(run, 's3:l-monitor')).toMatchObject({ status: 'done' }); // Bridge 조명은 폰 없이
    expect(item(run, 's3:l-desk')).toMatchObject({ status: 'disconnected', reason: 'phone_required' });
    expect(item(run, 's3:l-shelf')).toMatchObject({ status: 'disconnected', reason: 'phone_required' });
    expect(count(world, 'set', 'l-desk')).toBe(0);

    world.setPhoneBleReady(true); // 폰 앱이 다시 열렸다
    await tick();
    await pc.refreshAll();
    expect(count(world, 'set', 'l-desk')).toBe(0); // 쌓아 둔 요청이 없다
    expect(count(world, 'set', 'l-shelf')).toBe(0);
    expect(pc.getState().data.runs[0]!.status).toBe('partial');

    const retried = (await pc.retryFailed(run.id))!; // 사용자가 직접 누른 경우에만
    expect(count(world, 'set', 'l-desk')).toBe(1);
    expect(count(world, 'set', 'l-shelf')).toBe(1);
    expect(count(world, 'set', 'l-monitor')).toBe(1); // Bridge 조명은 다시 보내지 않았다
    expect(count(world, 'launchApp')).toBe(1);
    expect(retried.status).toBe('done');
  });

  it('데스크톱은 다른 컴퓨터의 동작을 실행하지 않고 지원하지 않음으로 표시한다', async () => {
    const { world, app, bundles } = await mobile();
    app.toggleFavorite('p-work', DEMO.win); // Mac 동작이 든 프리셋을 Windows에 복사
    await tick();
    const pc = await desktop(world, bundles[DEMO.win]!);
    const run = (await pc.runPreset('p-work'))!;
    expect(item(run, 's1')).toMatchObject({ status: 'unsupported', reason: 'other_computer' });
    expect(world.calls.filter((c) => c.target === DEMO.mac)).toEqual([]);
  });
});

describe('⑤ 부분 실패 후 실패 항목만 재시도', () => {
  it('성공한 기기와 실패한 기기가 구분되고, 재시도는 실패했던 항목에만 나간다', async () => {
    const { world, app } = await mobile();
    world.setLightPowered('l-shelf', false); // 그룹 조명 하나의 전원을 내림
    world.setAsleep(DEMO.win, true); // PC 연결 끊김
    const run = (await app.runPreset('p-game'))!;

    expect(run.status).toBe('partial');
    expect(item(run, 's1')).toMatchObject({ status: 'disconnected', reason: 'asleep' });
    expect(item(run, 's2')).toMatchObject({ status: 'needs_check', reason: 'prerequisite_failed' });
    expect(item(run, 's3:l-desk')).toMatchObject({ status: 'done', attempts: 1 });
    expect(item(run, 's3:l-shelf')).toMatchObject({ status: 'disconnected', reason: 'light_unreachable' });
    expect(item(run, 's3:l-monitor')).toMatchObject({ status: 'done', attempts: 1 });

    // 재연결만으로는 아무것도 다시 실행되지 않는다
    world.setAsleep(DEMO.win, false);
    world.setLightPowered('l-shelf', true);
    await tick();
    expect(count(world, 'setOutput')).toBe(0);
    expect(count(world, 'set', 'l-shelf')).toBe(0);

    const retried = (await app.retryFailed(run.id))!;
    expect(retried.id).toBe(run.id);
    expect(retried.status).toBe('done');
    expect(count(world, 'set', 'l-desk')).toBe(1); // 성공했던 조명은 그대로 1회
    expect(count(world, 'set', 'l-monitor')).toBe(1);
    expect(count(world, 'set', 'l-shelf')).toBe(1);
    expect(count(world, 'setOutput')).toBe(1);
    expect(count(world, 'launchApp')).toBe(1);
    expect(item(retried, 's3:l-desk').attempts).toBe(1);
    expect(item(retried, 's3:l-shelf').attempts).toBe(2);
    expect(item(retried, 's3:l-shelf').notes).toEqual(['color_unsupported']); // 색 미지원 조명은 밝기만 적용
    expect(app.getState().data.runs).toHaveLength(1);

    // 전부 성공한 실행에 재시도를 눌러도 아무 일도 없다
    const again = (await app.retryFailed(run.id))!;
    expect(world.calls).toHaveLength(5);
    expect(again.status).toBe('done');
  });
});

describe('⑥ 실행 후 외부 변경과 되돌리기', () => {
  async function ranWork() {
    const ctx = await mobile();
    const run = (await ctx.app.runPreset('p-work'))!; // Mac 볼륨 40 → 25, Arc 열기, 책상 조명 80%
    ctx.world.externalVolume(DEMO.mac, 60); // 사용자가 Mac에서 직접 볼륨을 올렸다
    await tick();
    return { ...ctx, run };
  }

  it('PC에서 바꾼 볼륨이 화면에 반영되고, 되돌리기 전에 덮어쓸 항목을 확인받는다', async () => {
    const { world, app, run } = await ranWork();
    expect(app.getState().computerStates[DEMO.mac]!.state!.volume).toBe(60);

    await app.requestUndo(run.id);
    const sheet = app.getState().sheet;
    expect(sheet?.kind).toBe('undo');
    if (sheet?.kind !== 'undo') throw new Error('unreachable');
    expect(sheet.plan.entries.find((e) => e.actionType === 'audio.setVolume')).toMatchObject({ before: 40, current: 60, conflict: true });
    expect(sheet.plan.entries.filter((e) => e.conflict)).toHaveLength(1);
    expect(world.situation().volume[DEMO.mac]).toBe(60); // 확인 전에는 아무것도 바꾸지 않는다
    expect(count(world, 'setVolume')).toBe(1);
  });

  it('`바꾼 값은 그대로 두기`를 고르면 직접 바꾼 볼륨은 남고 나머지만 돌아간다', async () => {
    const { world, app, run } = await ranWork();
    await app.requestUndo(run.id);
    await app.confirmUndo(false);
    expect(world.situation().volume[DEMO.mac]).toBe(60);
    const desk = await world.lightPort('mobile').getState(world.lights()[0]!);
    expect(desk).toMatchObject({ on: true, brightness: 70 }); // 실행 전 값
    expect(app.getState().notice?.key).toBe('undo_partial');
    expect(app.getState().data.runs[0]!.undoneAt).toBeTypeOf('number');
  });

  it('`덮어쓰고 되돌리기`를 고르면 볼륨도 실행 전 값으로 돌아가고, 열어 둔 앱은 닫지 않는다', async () => {
    const { world, app, run } = await ranWork();
    await app.requestUndo(run.id);
    await app.confirmUndo(true);
    expect(world.situation().volume[DEMO.mac]).toBe(40);
    expect(app.getState().sheet).toBeNull();
    expect(world.calls.map((c) => c.method).filter((m) => !['setVolume', 'set', 'launchApp'].includes(m))).toEqual([]);
    expect(count(world, 'launchApp')).toBe(1);
  });

  it('외부 변경이 없으면 확인 없이 바로 되돌린다', async () => {
    const { world, app } = await mobile();
    const run = (await app.runPreset('p-work'))!;
    await app.requestUndo(run.id);
    expect(app.getState().sheet).toBeNull();
    expect(world.situation().volume[DEMO.mac]).toBe(40);
    expect(app.getState().notice?.key).toBe('undo_done');
  });
});
