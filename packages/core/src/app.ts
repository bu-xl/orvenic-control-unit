/**
 * 모바일·데스크톱 UI가 함께 쓰는 앱 상태. 탭, 편집 초안, 열린 시트, 진행 중인 실행까지 여기에 둔다.
 * 화면이 회전하거나 다시 그려져도 이 객체는 그대로이므로 초안과 실행 결과가 사라지지 않는다.
 */
import {
  Automation,
  type AppSignal,
  Preset,
  SCHEMA_VERSION,
  Snapshot,
  type Action,
  type Bridge,
  type Computer,
  type ComputerState,
  type FavoritesBundle,
  type Light,
  type LightGroup,
  type LightPatch,
  type LightState,
  type Locale,
  type Reason,
  type Run,
  type RunItem,
  type Step,
} from '@orvenic/protocol';
import { Engine, type UndoPlan } from './engine';
import { findDuplicates } from './lights';
import { matchAutomations } from './automation';
import {
  canAddComputer,
  canAddPage,
  canCreatePreset,
  grantRewardedSlot,
  NO_ENTITLEMENT,
  type EntitlementState,
  type LimitResult,
} from './policy';
import { PortError, type ComputerPort, type LightPort } from './ports';

export type Tab = 'home' | 'computers' | 'lights' | 'settings';
export type SimpleSheet = 'pairing' | 'add_light' | 'history' | 'demo' | 'account' | 'backup';
export type LimitReason = Extract<LimitResult, { ok: false }>['reason'];
export type Sheet =
  | { kind: SimpleSheet }
  | { kind: 'paywall'; reason: LimitReason | null }
  | { kind: 'undo'; runId: string; plan: UndoPlan }
  | { kind: 'duplicate'; incoming: Light; candidates: Light[] };

export type NoticeKey =
  | 'save_failed'
  | 'control_failed'
  | 'undo_done'
  | 'undo_partial'
  | 'undo_nothing'
  | 'undo_unreachable'
  | 'imported'
  | 'light_merged';
export interface Notice {
  key: NoticeKey;
  reason?: Reason;
  at: number;
}

/** 프리셋 아이콘으로 고를 수 있는 이름(lucide). 폰 편집 화면과 데스크톱 표시가 같은 목록을 쓴다. */
export const PRESET_ICONS = ['gamepad-2', 'briefcase', 'moon', 'film', 'music', 'headphones', 'mic', 'sun', 'coffee', 'book-open', 'monitor', 'zap'] as const;
export type PresetIconName = (typeof PRESET_ICONS)[number];

export interface PresetDraft {
  /** null = 새 프리셋 */
  id: string | null;
  name: string;
  icon: string;
  steps: Step[];
  page: number;
}

export interface ComputerLive {
  /** 마지막으로 읽은 상태. 연결이 끊겨도 지우지 않고 checkedAt과 함께 보여 준다. */
  state: ComputerState | null;
  online: boolean;
  checkedAt: number;
}

export interface AppState {
  ready: boolean;
  /** 저장 데이터를 읽지 못했다. 이 상태에서는 기존 데이터를 덮어쓰지 않는다. */
  loadError: 'newer_version' | 'corrupt' | null;
  data: Snapshot;
  computerStates: Record<string, ComputerLive>;
  lightStates: Record<string, LightState | undefined>;
  entitlement: EntitlementState;
  runningPresetIds: string[];
  lastRunId: string | null;
  /** 컴퓨터별 즐겨찾기 복사 상태 */
  favoritesSync: Record<string, 'synced' | 'pending'>;
  tab: Tab;
  page: number;
  draft: PresetDraft | null;
  sheet: Sheet | null;
  notice: Notice | null;
}

export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
}

export function memoryStore(initial: Record<string, string> = {}): KeyValueStore & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    get: async (key) => data[key] ?? null,
    set: async (key, value) => {
      data[key] = value;
    },
  };
}

export class StorageError extends Error {
  constructor(public code: 'newer_version' | 'corrupt') {
    super(`storage: ${code}`);
  }
}

/** n → n+1 변환. 스키마를 바꿀 때 SCHEMA_VERSION을 올리고 여기에 추가한다. */
const MIGRATIONS: Record<number, (old: Record<string, unknown>) => Record<string, unknown>> = {};

/** 저장된 데이터를 현재 스키마로 올린다. 더 새 버전이거나 깨진 데이터는 고치려 들지 않고 오류로 알린다. */
export function migrateSnapshot(raw: unknown): Snapshot {
  if (!raw || typeof raw !== 'object') throw new StorageError('corrupt');
  let data = raw as Record<string, unknown>;
  let version = Number(data.schemaVersion);
  if (!Number.isInteger(version) || version < 1) throw new StorageError('corrupt');
  if (version > SCHEMA_VERSION) throw new StorageError('newer_version');
  while (version < SCHEMA_VERSION) {
    const step = MIGRATIONS[version];
    if (!step) throw new StorageError('corrupt');
    data = { ...step(data), schemaVersion: ++version };
  }
  const parsed = Snapshot.safeParse(data);
  if (!parsed.success) throw new StorageError('corrupt');
  return parsed.data;
}

export function emptySnapshot(locale: Locale): Snapshot {
  return {
    schemaVersion: SCHEMA_VERSION,
    computers: [],
    lights: [],
    groups: [],
    bridges: [],
    presets: [],
    runs: [],
    settings: { locale, bleHostPhoneId: null, pages: [locale === 'ko' ? '홈' : 'Home'], selectedComputerId: null },
    automations: [],
  };
}

export interface AppDeps {
  surface: 'mobile' | 'desktop';
  computers: ComputerPort;
  lights: LightPort;
  storage: KeyValueStore;
  defaultLocale: Locale;
  /** 처음 실행(저장 데이터 없음) 때의 초기 데이터. 데모 모드에서 쓴다. */
  seed?: () => Snapshot;
  initialEntitlement?: EntitlementState;
  /** 데스크톱: 이 컴퓨터의 id */
  localComputerId?: string;
  /** 모바일: 즐겨찾기 묶음을 해당 컴퓨터로 보낸다. 실패하면 reject. */
  pushFavorites?: (computerId: string, bundle: FavoritesBundle, phoneId: string) => Promise<void>;
  phoneId?: string;
  now?: () => number;
  newId?: () => string;
}

const MAX_RUNS = 30;
let counter = 0;
const defaultId = () => `${Date.now().toString(36)}-${(counter++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export class App {
  readonly engine: Engine;
  private state: AppState;
  private listeners = new Set<() => void>();
  private duplicateQueue: Light[] = [];
  private now: () => number;
  private newId: () => string;

  constructor(private deps: AppDeps) {
    this.now = deps.now ?? Date.now;
    this.newId = deps.newId ?? defaultId;
    this.state = {
      ready: false,
      loadError: null,
      data: emptySnapshot(deps.defaultLocale),
      computerStates: {},
      lightStates: {},
      entitlement: deps.initialEntitlement ?? NO_ENTITLEMENT,
      runningPresetIds: [],
      lastRunId: null,
      favoritesSync: {},
      tab: 'home',
      page: 0,
      draft: null,
      sheet: null,
      notice: null,
    };
    this.engine = new Engine({
      computers: deps.computers,
      lights: deps.lights,
      computerName: (id) => this.state.data.computers.find((c) => c.id === id)?.name,
      light: (id) => this.state.data.lights.find((l) => l.id === id),
      group: (id) => this.state.data.groups.find((g) => g.id === id),
      bridgeName: (id) => this.state.data.bridges.find((b) => b.id === id)?.name,
      now: this.now,
      newId: this.newId,
      localComputerId: deps.localComputerId,
    });
  }

  getState = (): AppState => this.state;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  private set(change: Partial<AppState>): void {
    this.state = { ...this.state, ...change };
    for (const fn of this.listeners) fn();
  }

  private setData(change: Partial<Snapshot>, save = true): void {
    this.set({ data: { ...this.state.data, ...change } });
    if (save) this.persist();
    // 폰에서 조명·그룹·Bridge가 바뀌면 연결된 모든 PC에 보낸다. PC는 이 목록으로 같은 조명을 직접(Bridge) 또는 폰을 거쳐(BLE) 조작한다.
    if (save && ('lights' in change || 'groups' in change || 'bridges' in change || 'automations' in change)) this.touchFavorites(this.state.data.computers.map((c) => c.id));
  }

  private notify(key: NoticeKey, reason?: Reason): void {
    this.set({ notice: { key, reason, at: this.now() } });
  }

  private persist(): void {
    if (this.state.loadError) return; // 읽지 못한 데이터를 빈 값으로 덮어쓰지 않는다
    this.deps.storage.set('snapshot', JSON.stringify(this.state.data)).catch(() => this.notify('save_failed'));
  }

  async init(): Promise<void> {
    try {
      const raw = await this.deps.storage.get('snapshot');
      const data = raw ? migrateSnapshot(JSON.parse(raw)) : (this.deps.seed?.() ?? emptySnapshot(this.deps.defaultLocale));
      const saved = await this.deps.storage.get('entitlement');
      const entitlement = saved ? { ...NO_ENTITLEMENT, ...(JSON.parse(saved) as EntitlementState) } : this.state.entitlement;
      this.set({ ready: true, data, entitlement, lastRunId: data.runs[0]?.id ?? null });
      if (!raw) this.persist();
    } catch (err) {
      this.set({ ready: true, loadError: err instanceof StorageError ? err.code : 'corrupt' });
      return;
    }
    await this.refreshAll();
  }

  // ── 화면 상태 ──────────────────────────────────────────────────────────

  setTab(tab: Tab): void {
    this.set({ tab });
  }

  setPage(page: number): void {
    this.set({ page: Math.max(0, Math.min(page, this.state.data.settings.pages.length - 1)) });
  }

  openSheet(sheet: Sheet): void {
    this.set({ sheet });
  }

  closeSheet(): void {
    this.set({ sheet: null });
    this.nextDuplicate();
  }

  dismissNotice(): void {
    this.set({ notice: null });
  }

  // ── 실시간 상태 ────────────────────────────────────────────────────────

  async refreshComputer(id: string): Promise<void> {
    const prev = this.state.computerStates[id];
    try {
      const state = await this.deps.computers.getState(id);
      this.setLive(id, { state, online: true, checkedAt: this.now() });
      if (this.state.favoritesSync[id] === 'pending') void this.pushFavorites(id);
    } catch {
      this.setLive(id, { state: prev?.state ?? null, online: false, checkedAt: prev?.checkedAt ?? 0 });
    }
  }

  async refreshLight(id: string): Promise<void> {
    const light = this.state.data.lights.find((l) => l.id === id);
    if (!light) return;
    let state: LightState | undefined;
    try {
      state = await this.deps.lights.getState(light);
    } catch {
      state = undefined;
    }
    this.set({ lightStates: { ...this.state.lightStates, [id]: state } });
  }

  async refreshAll(): Promise<void> {
    await Promise.all([
      ...this.state.data.computers.map((c) => this.refreshComputer(c.id)),
      ...this.state.data.lights.map((l) => this.refreshLight(l.id)),
    ]);
  }

  /** PC가 보낸 상태 변경 알림(사용자가 PC에서 직접 볼륨·출력을 바꾼 경우 등) */
  applyComputerState(id: string, state: ComputerState): void {
    this.setLive(id, { state, online: true, checkedAt: this.now() });
  }

  private setLive(id: string, live: ComputerLive): void {
    this.set({ computerStates: { ...this.state.computerStates, [id]: live } });
  }

  // ── 빠른 조작 (프리셋 없이 바로) ────────────────────────────────────────

  private async control(computerId: string, work: (op: string) => Promise<unknown>): Promise<void> {
    try {
      await work(`quick:${this.newId()}`);
    } catch (err) {
      this.notify('control_failed', err instanceof PortError ? (err.reason ?? (err.code === 'disconnected' ? 'asleep' : undefined)) : undefined);
    }
    await this.refreshComputer(computerId);
  }

  setVolume(computerId: string, volume: number): Promise<void> {
    return this.control(computerId, (op) => this.deps.computers.setVolume(computerId, volume, op));
  }

  setMuted(computerId: string, muted: boolean): Promise<void> {
    return this.control(computerId, (op) => this.deps.computers.setMute(computerId, muted, op));
  }

  setMicMuted(computerId: string, muted: boolean): Promise<void> {
    return this.control(computerId, (op) => this.deps.computers.setMicMute(computerId, muted, op));
  }

  setOutput(computerId: string, outputId: string): Promise<void> {
    return this.control(computerId, async (op) => {
      const output = this.state.computerStates[computerId]?.state?.outputs.find((o) => o.id === outputId);
      if (output && !output.connected) throw new PortError('output_unavailable', 'output_unavailable');
      await this.deps.computers.setOutput(computerId, outputId, op);
    });
  }

  launchApp(computerId: string, appId: string): Promise<void> {
    return this.control(computerId, (op) => this.deps.computers.launchApp(computerId, appId, op));
  }

  async setLight(target: { kind: 'light' | 'group'; id: string }, patch: LightPatch): Promise<void> {
    const ids = target.kind === 'group' ? (this.state.data.groups.find((g) => g.id === target.id)?.lightIds ?? []) : [target.id];
    const lights = ids.map((id) => this.state.data.lights.find((l) => l.id === id)).filter((l): l is Light => !!l);
    let failure: Reason | undefined;
    let failed = false;
    await Promise.all(
      lights.map(async (light) => {
        const p: LightPatch = { ...patch };
        if (!light.caps.color) delete p.color;
        if (!light.caps.brightness) delete p.brightness;
        if (p.on === undefined && p.brightness === undefined && p.color === undefined) return;
        try {
          await this.deps.lights.set(light, p, `quick:${this.newId()}`);
        } catch (err) {
          failed = true;
          failure = err instanceof PortError ? (err.reason ?? 'light_unreachable') : 'light_unreachable';
          await this.refreshLight(light.id);
          return;
        }
        // 보낸 직후에 다시 읽으면 조명이 아직 예전 값을 돌려줄 때가 있다(바는 100%인데 45%로 보이던 원인).
        // 기기가 받아들인 값을 그대로 반영하고, 실제 값은 다음 주기 새로고침이 맞춘다.
        const prev = this.state.lightStates[light.id];
        if (!prev) return void (await this.refreshLight(light.id));
        this.set({ lightStates: { ...this.state.lightStates, [light.id]: { ...prev, ...p, reachable: true, checkedAt: this.now() } } });
      }),
    );
    if (failed) this.notify('control_failed', failure);
  }

  // ── 프리셋 편집 ────────────────────────────────────────────────────────

  /** 새 프리셋은 한도를 먼저 확인한다. 막히면 요금제 시트를 열고 편집 화면은 열지 않는다. */
  startDraft(presetId?: string): LimitResult {
    const existing = presetId ? this.state.data.presets.find((p) => p.id === presetId) : undefined;
    if (existing) {
      this.set({ draft: { id: existing.id, name: existing.name, icon: existing.icon, steps: existing.steps, page: existing.page } });
      return { ok: true };
    }
    const limit = canCreatePreset(this.state.entitlement, this.now(), this.state.data.presets.length);
    if (!limit.ok) this.set({ sheet: { kind: 'paywall', reason: limit.reason } });
    else this.set({ draft: { id: null, name: '', icon: 'sparkles', steps: [], page: this.state.page } });
    return limit;
  }

  updateDraft(change: Partial<Pick<PresetDraft, 'name' | 'icon'>>): void {
    if (this.state.draft) this.set({ draft: { ...this.state.draft, ...change } });
  }

  addStep(action: Action): void {
    const d = this.state.draft;
    if (d && d.steps.length < 24) this.set({ draft: { ...d, steps: [...d.steps, { id: this.newId(), action, requiresPrevious: false }] } });
  }

  updateStep(stepId: string, change: Partial<Pick<Step, 'action' | 'requiresPrevious'>>): void {
    const d = this.state.draft;
    if (d) this.set({ draft: { ...d, steps: d.steps.map((s) => (s.id === stepId ? { ...s, ...change } : s)) } });
  }

  removeStep(stepId: string): void {
    const d = this.state.draft;
    if (d) this.set({ draft: { ...d, steps: d.steps.filter((s) => s.id !== stepId) } });
  }

  moveStep(stepId: string, direction: -1 | 1): void {
    const d = this.state.draft;
    if (!d) return;
    const from = d.steps.findIndex((s) => s.id === stepId);
    const to = from + direction;
    if (from < 0 || to < 0 || to >= d.steps.length) return;
    const steps = [...d.steps];
    [steps[from], steps[to]] = [steps[to]!, steps[from]!];
    this.set({ draft: { ...d, steps } });
  }

  /** 저장 전에 동작 하나만 실제로 실행해 본다. 실행 기록에는 남기지 않는다. */
  async testStep(stepId: string): Promise<RunItem[]> {
    const step = this.state.draft?.steps.find((s) => s.id === stepId);
    if (!step) return [];
    const run = await this.engine.run({
      id: `test:${stepId}`,
      name: 'test',
      icon: 'play',
      steps: [{ ...step, requiresPrevious: false }],
      page: 0,
      order: 0,
      favoriteOn: [],
      updatedAt: this.now(),
    });
    void this.refreshTargets(run);
    return run.items;
  }

  saveDraft(): LimitResult | { ok: false; reason: 'invalid' } {
    const d = this.state.draft;
    if (!d) return { ok: false, reason: 'invalid' };
    const { presets } = this.state.data;
    const existing = d.id ? presets.find((p) => p.id === d.id) : undefined;
    if (!existing) {
      const limit = canCreatePreset(this.state.entitlement, this.now(), presets.length);
      if (!limit.ok) {
        // 초안은 지우지 않는다. 요금제 시트를 닫으면 편집 화면으로 돌아온다.
        this.set({ sheet: { kind: 'paywall', reason: limit.reason } });
        return limit;
      }
    }
    const parsed = Preset.safeParse({
      id: existing?.id ?? this.newId(),
      name: d.name.trim(),
      icon: d.icon,
      steps: d.steps,
      page: d.page,
      order: existing?.order ?? presets.filter((p) => p.page === d.page).length,
      favoriteOn: existing?.favoriteOn ?? [],
      updatedAt: this.now(),
    });
    if (!parsed.success || parsed.data.steps.length === 0) return { ok: false, reason: 'invalid' };
    const preset = parsed.data;
    this.set({ draft: null });
    this.setData({ presets: existing ? presets.map((p) => (p.id === preset.id ? preset : p)) : [...presets, preset] });
    this.touchFavorites(preset.favoriteOn);
    return { ok: true };
  }

  discardDraft(): void {
    this.set({ draft: null });
  }

  deletePreset(id: string): void {
    const preset = this.state.data.presets.find((p) => p.id === id);
    if (!preset) return;
    this.setData({ presets: this.state.data.presets.filter((p) => p.id !== id), automations: this.state.data.automations.filter((a) => a.presetId !== id) });
    if (this.state.draft?.id === id) this.set({ draft: null });
    this.touchFavorites(preset.favoriteOn);
  }

  duplicatePreset(id: string): LimitResult {
    const source = this.state.data.presets.find((p) => p.id === id);
    if (!source) return { ok: true };
    const limit = canCreatePreset(this.state.entitlement, this.now(), this.state.data.presets.length);
    if (!limit.ok) {
      this.set({ sheet: { kind: 'paywall', reason: limit.reason } });
      return limit;
    }
    const copy: Preset = {
      ...source,
      id: this.newId(),
      name: `${source.name} 2`.slice(0, 40),
      steps: source.steps.map((s) => ({ ...s, id: this.newId() })),
      order: this.state.data.presets.filter((p) => p.page === source.page).length,
      favoriteOn: [],
      updatedAt: this.now(),
    };
    this.setData({ presets: [...this.state.data.presets, copy] });
    return { ok: true };
  }

  movePreset(id: string, direction: -1 | 1): void {
    const me = this.state.data.presets.find((p) => p.id === id);
    if (!me) return;
    const page = this.state.data.presets.filter((p) => p.page === me.page).sort((a, b) => a.order - b.order);
    const from = page.findIndex((p) => p.id === id);
    const to = from + direction;
    if (to < 0 || to >= page.length) return;
    [page[from], page[to]] = [page[to]!, page[from]!];
    const order = new Map(page.map((p, i) => [p.id, i]));
    this.setData({ presets: this.state.data.presets.map((p) => (order.has(p.id) ? { ...p, order: order.get(p.id)! } : p)) });
  }

  /** 프리셋을 지정한 컴퓨터의 즐겨찾기로 복사하거나 뺀다. */
  toggleFavorite(presetId: string, computerId: string): void {
    this.setData({
      presets: this.state.data.presets.map((p) =>
        p.id === presetId
          ? { ...p, favoriteOn: p.favoriteOn.includes(computerId) ? p.favoriteOn.filter((c) => c !== computerId) : [...p.favoriteOn, computerId] }
          : p,
      ),
    });
    this.touchFavorites([computerId]);
  }

  private touchFavorites(computerIds?: string[]): void {
    if (!this.deps.pushFavorites) return;
    const ids = computerIds ?? this.state.data.computers.filter((c) => this.state.data.presets.some((p) => p.favoriteOn.includes(c.id))).map((c) => c.id);
    for (const id of new Set(ids)) void this.pushFavorites(id);
  }

  private async pushFavorites(computerId: string): Promise<void> {
    const push = this.deps.pushFavorites;
    if (!push || !this.state.data.computers.some((c) => c.id === computerId)) return;
    this.set({ favoritesSync: { ...this.state.favoritesSync, [computerId]: 'pending' } });
    const { presets, lights, groups, bridges } = this.state.data;
    // 자동화가 실행할 프리셋은 즐겨찾기가 아니어도 그 PC에 있어야 한다.
    const automations = this.state.data.automations.filter((a) => a.computerId === computerId);
    const needed = new Set(automations.map((a) => a.presetId));
    const bundle: FavoritesBundle = {
      automations,
      presets: presets.filter((p) => p.favoriteOn.includes(computerId) || needed.has(p.id)),
      lights,
      groups,
      bridges,
      fromPhoneId: this.deps.phoneId ?? 'phone',
      sentAt: this.now(),
    };
    try {
      await push(computerId, bundle, bundle.fromPhoneId);
      this.set({ favoritesSync: { ...this.state.favoritesSync, [computerId]: 'synced' } });
    } catch {
      // pending으로 남긴다. 그 컴퓨터가 다시 연결되면 refreshComputer가 다시 보낸다.
    }
  }

  /** 데스크톱: 폰이 보내 준 즐겨찾기로 교체한다. */
  importFavorites(bundle: FavoritesBundle): void {
    this.setData({ presets: bundle.presets, lights: bundle.lights, groups: bundle.groups, bridges: bundle.bridges, automations: bundle.automations });
    void this.refreshAll();
  }

  // ── 실행 ───────────────────────────────────────────────────────────────

  /** 같은 프리셋이 실행 중일 때 다시 누르면 새로 시작하지 않고 진행 중인 실행의 결과를 돌려준다. */
  async runPreset(id: string): Promise<Run | null> {
    const preset = this.state.data.presets.find((p) => p.id === id);
    if (!preset) return null;
    const run = await this.engine.run(preset, (r) => this.trackRun(r));
    this.persist();
    void this.refreshTargets(run);
    return run;
  }

  async retryFailed(runId: string): Promise<Run | null> {
    const run = this.state.data.runs.find((r) => r.id === runId);
    if (!run) return null;
    const next = await this.engine.retryFailed(run, (r) => this.trackRun(r));
    this.persist();
    void this.refreshTargets(next);
    return next;
  }

  private trackRun(run: Run): void {
    const running = this.state.runningPresetIds.filter((id) => id !== run.presetId);
    if (run.status === 'running') running.push(run.presetId);
    this.set({
      data: { ...this.state.data, runs: [run, ...this.state.data.runs.filter((r) => r.id !== run.id)].slice(0, MAX_RUNS) },
      lastRunId: run.id,
      runningPresetIds: running,
    });
  }

  private async refreshTargets(run: Run): Promise<void> {
    const computers = new Set(run.items.filter((i) => i.targetKind === 'computer').map((i) => i.targetId));
    const lights = run.items.some((i) => i.targetKind === 'bridge')
      ? this.state.data.lights.map((l) => l.id)
      : run.items.filter((i) => i.targetKind === 'light').map((i) => i.targetId);
    await Promise.all([...[...computers].map((id) => this.refreshComputer(id)), ...[...new Set(lights)].map((id) => this.refreshLight(id))]);
  }

  /**
   * 되돌리기를 요청한다. 실행 뒤 다른 곳에서 바뀐 값이 있으면 바로 되돌리지 않고 확인 시트를 연다.
   */
  async requestUndo(runId: string): Promise<UndoPlan | null> {
    const run = this.state.data.runs.find((r) => r.id === runId);
    if (!run) return null;
    const plan = await this.engine.planUndo(run);
    if (plan.entries.length === 0) this.notify(plan.unreachable.length > 0 ? 'undo_unreachable' : 'undo_nothing');
    else if (plan.entries.some((e) => e.conflict)) this.set({ sheet: { kind: 'undo', runId, plan } });
    else await this.applyUndo(run, plan, false);
    return plan;
  }

  /** 확인 시트의 선택. overwrite=false면 사용자가 직접 바꾼 값은 그대로 둔다. */
  async confirmUndo(overwrite: boolean): Promise<void> {
    const sheet = this.state.sheet;
    if (sheet?.kind !== 'undo') return;
    const run = this.state.data.runs.find((r) => r.id === sheet.runId);
    this.set({ sheet: null });
    if (run) await this.applyUndo(run, sheet.plan, overwrite);
  }

  private async applyUndo(run: Run, plan: UndoPlan, overwrite: boolean): Promise<void> {
    const result = await this.engine.applyUndo(run, plan, overwrite);
    this.setData({ runs: this.state.data.runs.map((r) => (r.id === run.id ? result.run : r)) });
    const skipped = plan.entries.length - result.restored.length;
    this.notify(skipped > 0 || plan.unreachable.length > 0 ? 'undo_partial' : 'undo_done');
    await this.refreshTargets(run);
  }

  // ── 기기 ───────────────────────────────────────────────────────────────

  /** QR 페어링이 끝난 컴퓨터를 등록한다. 같은 id면 주소만 갱신한다(다시 페어링). */
  addComputer(computer: Computer): LimitResult {
    const { computers, settings } = this.state.data;
    const existing = computers.find((c) => c.id === computer.id);
    if (existing) {
      this.setData({ computers: computers.map((c) => (c.id === computer.id ? { ...computer, name: c.name } : c)) });
    } else {
      const limit = canAddComputer(this.state.entitlement, this.now(), computers, computer.platform);
      if (!limit.ok) {
        this.set({ sheet: { kind: 'paywall', reason: limit.reason } });
        return limit;
      }
      this.setData({
        computers: [...computers, computer],
        settings: { ...settings, selectedComputerId: settings.selectedComputerId ?? computer.id },
      });
    }
    void this.refreshComputer(computer.id);
    return { ok: true };
  }

  renameComputer(id: string, name: string): void {
    const trimmed = name.trim().slice(0, 60);
    if (trimmed) this.setData({ computers: this.state.data.computers.map((c) => (c.id === id ? { ...c, name: trimmed } : c)) });
  }

  // ── 자동화 ─────────────────────────────────────────────────────────────

  /** 폰에서 만들고 고친다. 바뀌면 setData가 그 PC로 보낸다. */
  saveAutomation(automation: Automation): void {
    const parsed = Automation.parse(automation);
    const list = this.state.data.automations;
    this.setData({ automations: list.some((a) => a.id === parsed.id) ? list.map((a) => (a.id === parsed.id ? parsed : a)) : [...list, parsed] });
  }

  removeAutomation(id: string): void {
    this.setData({ automations: this.state.data.automations.filter((a) => a.id !== id) });
  }

  newAutomationId(): string {
    return this.newId();
  }

  /** 데스크톱: 허브가 알려 준 등록 앱의 상태 변화. 맞는 자동화의 프리셋을 실행한다. */
  async handleAppSignal(computerId: string, appId: string, signal: AppSignal): Promise<void> {
    const hits = matchAutomations(this.state.data.automations, computerId, appId, signal, new Date(this.now()));
    for (const a of hits) await this.runPreset(a.presetId);
  }

  removeComputer(id: string): void {
    const { computers, presets, settings } = this.state.data;
    const rest = computers.filter((c) => c.id !== id);
    this.setData({
      computers: rest,
      automations: this.state.data.automations.filter((a) => a.computerId !== id),
      presets: presets.map((p) => ({ ...p, favoriteOn: p.favoriteOn.filter((c) => c !== id) })),
      settings: { ...settings, selectedComputerId: settings.selectedComputerId === id ? (rest[0]?.id ?? null) : settings.selectedComputerId },
    });
  }

  selectComputer(id: string): void {
    if (this.state.data.computers.some((c) => c.id === id)) {
      this.setData({ settings: { ...this.state.data.settings, selectedComputerId: id } });
    }
  }

  /**
   * 검색된 조명을 추가한다. 이미 있는 조명과 같은 것이 확실하면 합치고,
   * 이름만 같아 확신할 수 없으면 사용자에게 묻는다(시트).
   */
  addLight(incoming: Light): 'added' | 'merged' | 'ask' {
    const { same, ask } = findDuplicates(this.state.data.lights, incoming);
    if (same) {
      if (same.transport !== incoming.transport) this.addAlias(same.id, incoming.remoteId);
      return 'merged';
    }
    if (ask.length > 0) {
      this.duplicateQueue.push(incoming);
      this.nextDuplicate();
      return 'ask';
    }
    this.setData({ lights: [...this.state.data.lights, incoming] });
    void this.refreshLight(incoming.id);
    return 'added';
  }

  /** 중복 확인 시트의 답. sameAsId=null이면 다른 조명으로 따로 추가한다. */
  resolveDuplicate(sameAsId: string | null): void {
    const sheet = this.state.sheet;
    if (sheet?.kind !== 'duplicate') return;
    this.set({ sheet: null });
    if (sameAsId) {
      this.addAlias(sameAsId, sheet.incoming.remoteId);
      this.notify('light_merged');
    } else {
      this.setData({ lights: [...this.state.data.lights, sheet.incoming] });
      void this.refreshLight(sheet.incoming.id);
    }
    this.nextDuplicate();
  }

  private nextDuplicate(): void {
    if (this.state.sheet) return;
    const incoming = this.duplicateQueue.shift();
    if (!incoming) return;
    const { same, ask } = findDuplicates(this.state.data.lights, incoming);
    if (same) return this.nextDuplicate();
    if (ask.length === 0) {
      this.setData({ lights: [...this.state.data.lights, incoming] });
      return this.nextDuplicate();
    }
    this.set({ sheet: { kind: 'duplicate', incoming, candidates: ask } });
  }

  private addAlias(lightId: string, remoteId: string): void {
    this.setData({
      lights: this.state.data.lights.map((l) => (l.id === lightId ? { ...l, aliases: [...new Set([...(l.aliases ?? []), remoteId])] } : l)),
    });
  }

  renameLight(id: string, name: string): void {
    const trimmed = name.trim().slice(0, 60);
    if (trimmed) this.setData({ lights: this.state.data.lights.map((l) => (l.id === id ? { ...l, name: trimmed } : l)) });
    this.touchFavorites();
  }

  removeLight(id: string): void {
    this.setData({
      lights: this.state.data.lights.filter((l) => l.id !== id),
      groups: this.state.data.groups.map((g) => ({ ...g, lightIds: g.lightIds.filter((l) => l !== id) })),
    });
    this.touchFavorites();
  }

  saveGroup(group: LightGroup): void {
    const { groups } = this.state.data;
    this.setData({ groups: groups.some((g) => g.id === group.id) ? groups.map((g) => (g.id === group.id ? group : g)) : [...groups, group] });
    this.touchFavorites();
  }

  removeGroup(id: string): void {
    this.setData({ groups: this.state.data.groups.filter((g) => g.id !== id) });
    this.touchFavorites();
  }

  /** Bridge와 거기서 읽은 조명을 등록한다. 조명은 하나씩 중복 판정을 거친다. */
  addBridge(bridge: Bridge, lights: Light[]): void {
    const { bridges } = this.state.data;
    this.setData({ bridges: bridges.some((b) => b.id === bridge.id) ? bridges.map((b) => (b.id === bridge.id ? bridge : b)) : [...bridges, bridge] });
    for (const light of lights) this.addLight(light);
    this.touchFavorites();
  }

  removeBridge(id: string): void {
    const gone = new Set(this.state.data.lights.filter((l) => l.bridgeId === id).map((l) => l.id));
    this.setData({
      bridges: this.state.data.bridges.filter((b) => b.id !== id),
      lights: this.state.data.lights.filter((l) => !gone.has(l.id)),
      groups: this.state.data.groups.map((g) => ({ ...g, lightIds: g.lightIds.filter((l) => !gone.has(l)) })),
    });
    this.touchFavorites();
  }

  // ── 요금제·설정·백업 ────────────────────────────────────────────────────

  setEntitlement(entitlement: EntitlementState): void {
    this.set({ entitlement });
    this.deps.storage.set('entitlement', JSON.stringify(entitlement)).catch(() => this.notify('save_failed'));
  }

  /** 보상형 광고를 끝까지 본 뒤 호출한다. */
  grantRewardedSlot(): void {
    this.setEntitlement(grantRewardedSlot(this.state.entitlement, this.now()));
  }

  setLocale(locale: Locale): void {
    this.setData({ settings: { ...this.state.data.settings, locale } });
  }

  setBleHost(phoneId: string | null): void {
    this.setData({ settings: { ...this.state.data.settings, bleHostPhoneId: phoneId } });
  }

  addPage(name: string): LimitResult {
    const { settings } = this.state.data;
    const limit = canAddPage(this.state.entitlement, this.now(), settings.pages.length);
    if (!limit.ok) {
      this.set({ sheet: { kind: 'paywall', reason: limit.reason } });
      return limit;
    }
    const trimmed = name.trim().slice(0, 20);
    if (trimmed) {
      this.setData({ settings: { ...settings, pages: [...settings.pages, trimmed] } });
      this.set({ page: settings.pages.length });
    }
    return { ok: true };
  }

  /** 백업·동기화에 올리는 데이터. 실행 기록은 기기에만 둔다. */
  exportData(): Snapshot {
    return { ...this.state.data, runs: [] };
  }

  /** 백업·동기화에서 받은 데이터로 교체한다. 형식이 맞지 않으면 throw하고 기존 데이터는 그대로 둔다. */
  importData(raw: unknown): void {
    const incoming = migrateSnapshot(raw);
    this.set({ draft: null, page: 0, loadError: null });
    this.setData({ ...incoming, runs: this.state.data.runs });
    this.notify('imported');
    void this.refreshAll();
  }
}
