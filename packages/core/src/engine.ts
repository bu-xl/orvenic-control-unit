import type {
  Action,
  ComputerState,
  ItemStatus,
  Light,
  LightGroup,
  LightPatch,
  LightState,
  Preset,
  Reason,
  Run,
  RunItem,
  Step,
} from '@orvenic/protocol';
import { PortError, type ComputerPort, type LightPort } from './ports';

export interface EngineContext {
  computers: ComputerPort;
  lights: LightPort;
  computerName(id: string): string | undefined;
  light(id: string): Light | undefined;
  group(id: string): LightGroup | undefined;
  bridgeName(id: string): string | undefined;
  now(): number;
  newId(): string;
  /** 데스크톱에서만 설정. 다른 컴퓨터를 대상으로 한 동작은 실행하지 않고 `지원하지 않음`으로 남긴다. */
  localComputerId?: string;
}

type Outcome = Pick<RunItem, 'status'> & Partial<Pick<RunItem, 'reason' | 'notes' | 'undo'>>;

interface Task {
  key: string;
  /** 같은 레인은 순서대로, 다른 레인은 동시에 실행한다 */
  lane: string;
  step: Step;
  base: Pick<RunItem, 'actionType' | 'targetKind' | 'targetId' | 'targetName' | 'detail'>;
  exec(op: string): Promise<Outcome>;
}

export interface UndoEntry {
  key: string;
  targetName: string;
  actionType: string;
  before: unknown;
  current: unknown;
  /** 실행 뒤 다른 곳에서 값이 바뀌었다 → 덮어쓰기 전에 확인이 필요 */
  conflict: boolean;
}

export interface UndoPlan {
  runId: string;
  entries: UndoEntry[];
  /** 지금 값을 읽을 수 없어 되돌릴 수 없는 항목 */
  unreachable: { key: string; targetName: string }[];
}

const OK: ItemStatus[] = ['done', 'sent_unverified'];
const RETRYABLE: ItemStatus[] = ['disconnected', 'needs_check'];
const isOk = (s: ItemStatus) => OK.includes(s);

export function isRetryable(item: RunItem): boolean {
  return RETRYABLE.includes(item.status);
}

export function aggregateStatus(items: RunItem[]): ItemStatus {
  if (items.length === 0) return 'done';
  if (items.some((i) => i.status === 'running')) return 'running';
  if (items.every((i) => i.status === 'done')) return 'done';
  const ok = items.filter((i) => isOk(i.status)).length;
  if (ok === items.length) return 'sent_unverified';
  if (ok > 0) return 'partial';
  if (items.every((i) => i.status === 'unsupported')) return 'unsupported';
  return items.some((i) => i.status === 'disconnected') ? 'disconnected' : 'needs_check';
}

function fromError(err: unknown, fallback: Reason): Outcome {
  if (!(err instanceof PortError)) return { status: 'needs_check', reason: 'not_applied' };
  switch (err.code) {
    case 'disconnected':
      return { status: 'disconnected', reason: err.reason ?? fallback };
    case 'unsupported':
      return { status: 'unsupported', reason: err.reason };
    case 'output_unavailable':
      return { status: 'needs_check', reason: 'output_unavailable' };
    case 'not_allowed':
      return { status: 'needs_check', reason: 'not_allowed' };
    case 'timeout':
      return { status: 'needs_check', reason: 'timeout' };
  }
}

const near = (a: number, b: number, tolerance: number) => Math.abs(a - b) <= tolerance;

export class Engine {
  /** 실행 중인 프리셋 → 진행 중인 실행. 더블탭·회전·재전송으로 같은 프리셋이 두 번 시작되지 않게 한다. */
  private inflight = new Map<string, Promise<Run>>();

  constructor(private ctx: EngineContext) {}

  isRunning(presetId: string): boolean {
    return this.inflight.has(presetId);
  }

  /** 같은 프리셋이 실행 중이면 새로 시작하지 않고 그 실행의 결과를 돌려준다. */
  run(preset: Preset, onUpdate: (run: Run) => void = () => {}): Promise<Run> {
    const existing = this.inflight.get(preset.id);
    if (existing) return existing;
    const tasks = this.expand(preset.steps);
    const run: Run = {
      id: this.ctx.newId(),
      presetId: preset.id,
      presetName: preset.name,
      steps: preset.steps,
      startedAt: this.ctx.now(),
      finishedAt: null,
      status: 'running',
      items: tasks.map((t) => ({ key: t.key, stepId: t.step.id, ...t.base, status: 'running', notes: [], attempts: 0 })),
    };
    return this.track(preset.id, this.execute(run, tasks, () => true, onUpdate));
  }

  /** 실패한 항목만 다시 보낸다. 성공한 항목은 건드리지 않는다. */
  retryFailed(run: Run, onUpdate: (run: Run) => void = () => {}): Promise<Run> {
    const existing = this.inflight.get(run.presetId);
    if (existing) return existing;
    const retry = new Set(run.items.filter(isRetryable).map((i) => i.key));
    if (retry.size === 0) return Promise.resolve(run);
    const next: Run = { ...run, status: 'running', finishedAt: null };
    return this.track(run.presetId, this.execute(next, this.expand(run.steps), (i) => retry.has(i.key), onUpdate));
  }

  private track(presetId: string, work: Promise<Run>): Promise<Run> {
    const tracked = work.finally(() => this.inflight.delete(presetId));
    this.inflight.set(presetId, tracked);
    return tracked;
  }

  private async execute(
    start: Run,
    tasks: Task[],
    selected: (item: RunItem) => boolean,
    onUpdate: (run: Run) => void,
  ): Promise<Run> {
    let run = start;
    const patch = (key: string, change: Partial<RunItem>) => {
      run = { ...run, items: run.items.map((i) => (i.key === key ? { ...i, ...change } : i)) };
      onUpdate(run);
    };
    const item = (key: string) => run.items.find((i) => i.key === key);
    onUpdate(run);

    const lanes = new Map<string, Task[]>();
    for (const t of tasks) lanes.set(t.lane, [...(lanes.get(t.lane) ?? []), t]);

    await Promise.all(
      [...lanes.values()].map(async (lane) => {
        let prevOk = true;
        for (const task of lane) {
          const current = item(task.key);
          if (!current) continue; // 실행 뒤 조명이 삭제된 경우
          if (!selected(current)) {
            prevOk = isOk(current.status);
            continue;
          }
          if (task.step.requiresPrevious && !prevOk) {
            patch(task.key, { status: 'needs_check', reason: 'prerequisite_failed', undo: undefined });
            continue;
          }
          const attempts = current.attempts + 1;
          patch(task.key, { status: 'running', reason: undefined, attempts });
          const outcome = await task.exec(`${run.id}:${task.key}:${attempts}`);
          patch(task.key, { reason: undefined, notes: [], undo: undefined, ...outcome });
          prevOk = isOk(outcome.status);
        }
      }),
    );

    run = { ...run, status: aggregateStatus(run.items), finishedAt: this.ctx.now() };
    onUpdate(run);
    return run;
  }

  // ── 동작 → 작업 ────────────────────────────────────────────────────────

  private expand(steps: Step[]): Task[] {
    const tasks: Task[] = [];
    for (const step of steps) {
      const a = step.action;
      if (a.type === 'light.set') {
        const ids = a.target.kind === 'group' ? (this.ctx.group(a.target.id)?.lightIds ?? []) : [a.target.id];
        for (const lightId of ids) {
          const light = this.ctx.light(lightId);
          if (!light) continue;
          tasks.push({
            key: `${step.id}:${light.id}`,
            lane: `light:${light.id}`,
            step,
            base: {
              actionType: a.type,
              targetKind: 'light',
              targetId: light.id,
              targetName: light.name,
              detail: describePatch(a.patch),
            },
            exec: (op) => this.setLight(light, a.patch, op),
          });
        }
      } else if (a.type === 'hue.scene') {
        tasks.push({
          key: step.id,
          lane: `bridge:${a.bridgeId}`,
          step,
          base: {
            actionType: a.type,
            targetKind: 'bridge',
            targetId: a.bridgeId,
            targetName: this.ctx.bridgeName(a.bridgeId) ?? 'Hue Bridge',
            detail: a.sceneName,
          },
          exec: async (op) => {
            try {
              await this.ctx.lights.recallScene(a.bridgeId, a.sceneId, op);
              // Bridge가 요청을 받았다는 것만 안다. 각 조명의 결과는 다시 읽지 않는다.
              return { status: 'sent_unverified' };
            } catch (err) {
              return fromError(err, 'bridge_unlinked');
            }
          },
        });
      } else {
        tasks.push({
          key: step.id,
          lane: `pc:${a.computerId}`,
          step,
          base: {
            actionType: a.type,
            targetKind: 'computer',
            targetId: a.computerId,
            targetName: this.ctx.computerName(a.computerId) ?? a.computerId,
            detail: describeComputerAction(a),
          },
          exec: (op) => this.computerAction(a, op),
        });
      }
    }
    return tasks;
  }

  private async computerAction(a: Exclude<Action, { type: 'light.set' | 'hue.scene' }>, op: string): Promise<Outcome> {
    const { computers, localComputerId } = this.ctx;
    const id = a.computerId;
    if (localComputerId && id !== localComputerId) return { status: 'unsupported', reason: 'other_computer' };
    try {
      if (a.type === 'app.launch') {
        const { verified } = await computers.launchApp(id, a.appId, op);
        return { status: verified ? 'done' : 'sent_unverified' };
      }
      const before = await computers.getState(id);
      if (a.type === 'audio.setOutput') {
        if (!before.canSwitchOutput) return { status: 'unsupported', reason: 'switch_unsupported' };
        const target = before.outputs.find((o) => o.id === a.outputId);
        // 미연결 장치로는 전환을 시도하지 않는다 → 기존 출력이 그대로 유지된다.
        if (!target?.connected) return { status: 'needs_check', reason: 'output_unavailable' };
        if (before.defaultOutputId !== target.id) await computers.setOutput(id, target.id, op);
        return this.verifyComputer(id, (s) => s.defaultOutputId === target.id, before.defaultOutputId, target.id);
      }
      if (a.type === 'audio.setVolume') {
        await computers.setVolume(id, a.volume, op);
        return this.verifyComputer(id, (s) => near(s.volume, a.volume, 1), before.volume, a.volume);
      }
      if (a.type === 'audio.setMute') {
        await computers.setMute(id, a.muted, op);
        return this.verifyComputer(id, (s) => s.muted === a.muted, before.muted, a.muted);
      }
      if (before.micMuted === null) return { status: 'unsupported' };
      await computers.setMicMute(id, a.muted, op);
      return this.verifyComputer(id, (s) => s.micMuted === a.muted, before.micMuted, a.muted);
    } catch (err) {
      return fromError(err, 'asleep');
    }
  }

  /** 설정을 바꾼 뒤 실제 값을 다시 읽는다. 읽을 수 없으면 `전송됨 · 확인 불가`. */
  private async verifyComputer(
    id: string,
    matches: (s: ComputerState) => boolean,
    before: unknown,
    after: unknown,
  ): Promise<Outcome> {
    let state: ComputerState;
    try {
      state = await this.ctx.computers.getState(id);
    } catch {
      return { status: 'sent_unverified' };
    }
    return matches(state) ? { status: 'done', undo: { before, after } } : { status: 'needs_check', reason: 'not_applied' };
  }

  private async setLight(light: Light, requested: LightPatch, op: string): Promise<Outcome> {
    const notes: Reason[] = [];
    const patch: LightPatch = { ...requested };
    if (patch.color !== undefined && !light.caps.color) {
      delete patch.color;
      notes.push('color_unsupported');
    }
    if (patch.brightness !== undefined && !light.caps.brightness) delete patch.brightness;
    if (patch.on === undefined && patch.brightness === undefined && patch.color === undefined) {
      return { status: 'unsupported', reason: notes[0], notes };
    }
    try {
      const before = await this.ctx.lights.getState(light);
      if (!before.reachable) return { status: 'disconnected', reason: 'light_unreachable', notes };
      await this.ctx.lights.set(light, patch, op);
      let after: LightState;
      try {
        after = await this.ctx.lights.getState(light);
      } catch {
        return { status: 'sent_unverified', notes };
      }
      const applied =
        (patch.on === undefined || after.on === patch.on) &&
        (patch.brightness === undefined || !after.on || near(after.brightness, patch.brightness, 2));
      if (!applied) return { status: 'needs_check', reason: 'not_applied', notes };
      return {
        status: 'done',
        notes,
        undo: { before: lightValue(before), after: lightValue(after) },
      };
    } catch (err) {
      return { ...fromError(err, 'light_unreachable'), notes };
    }
  }

  // ── 되돌리기 ───────────────────────────────────────────────────────────

  /** 되돌릴 수 있는 항목과, 실행 뒤 값이 바뀌어 확인이 필요한 항목을 가려낸다. 아무것도 바꾸지 않는다. */
  async planUndo(run: Run): Promise<UndoPlan> {
    const plan: UndoPlan = { runId: run.id, entries: [], unreachable: [] };
    const states = new Map<string, Promise<ComputerState>>();
    for (const item of run.items) {
      if (item.status !== 'done' || !item.undo) continue;
      try {
        let current: unknown;
        if (item.targetKind === 'light') {
          const light = this.ctx.light(item.targetId);
          if (!light) continue;
          current = lightValue(await this.ctx.lights.getState(light));
        } else {
          if (!states.has(item.targetId)) states.set(item.targetId, this.ctx.computers.getState(item.targetId));
          current = computerValue(item.actionType, await states.get(item.targetId)!);
        }
        if (sameValue(current, item.undo.before)) continue; // 이미 이전 값
        plan.entries.push({
          key: item.key,
          targetName: item.targetName,
          actionType: item.actionType,
          before: item.undo.before,
          current,
          conflict: !sameValue(current, item.undo.after),
        });
      } catch {
        plan.unreachable.push({ key: item.key, targetName: item.targetName });
      }
    }
    return plan;
  }

  /**
   * 확인된 볼륨·음소거·출력·조명만 이전 값으로 돌린다. 열어 둔 앱은 닫지 않는다.
   * overwriteConflicts=false면 실행 뒤 사용자가 직접 바꾼 항목은 그대로 둔다.
   */
  async applyUndo(run: Run, plan: UndoPlan, overwriteConflicts: boolean): Promise<{ run: Run; restored: string[]; failed: string[] }> {
    const restored: string[] = [];
    const failed: string[] = [];
    for (const entry of [...plan.entries].reverse()) {
      if (entry.conflict && !overwriteConflicts) continue;
      const item = run.items.find((i) => i.key === entry.key);
      if (!item) continue;
      const op = `${run.id}:${entry.key}:undo`;
      try {
        if (item.targetKind === 'light') {
          const light = this.ctx.light(item.targetId);
          if (!light) continue;
          const b = entry.before as ReturnType<typeof lightValue>;
          const patch: LightPatch = { on: b.on };
          if (light.caps.brightness && b.on) patch.brightness = b.brightness;
          if (light.caps.color && b.on && b.color) patch.color = b.color;
          await this.ctx.lights.set(light, patch, op);
        } else if (item.actionType === 'audio.setOutput') {
          if (typeof entry.before !== 'string') continue;
          await this.ctx.computers.setOutput(item.targetId, entry.before, op);
        } else if (item.actionType === 'audio.setVolume') {
          await this.ctx.computers.setVolume(item.targetId, entry.before as number, op);
        } else if (item.actionType === 'audio.setMute') {
          await this.ctx.computers.setMute(item.targetId, entry.before as boolean, op);
        } else if (item.actionType === 'mic.setMute') {
          await this.ctx.computers.setMicMute(item.targetId, entry.before as boolean, op);
        } else continue;
        restored.push(entry.key);
      } catch {
        failed.push(entry.key);
      }
    }
    return { run: { ...run, undoneAt: this.ctx.now() }, restored, failed };
  }
}

function lightValue(s: LightState): { on: boolean; brightness: number; color: string | null } {
  return { on: s.on, brightness: s.brightness, color: s.color };
}

function computerValue(actionType: string, s: ComputerState): unknown {
  if (actionType === 'audio.setOutput') return s.defaultOutputId;
  if (actionType === 'audio.setVolume') return s.volume;
  if (actionType === 'audio.setMute') return s.muted;
  return s.micMuted;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return near(a, b, 1);
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const x = a as ReturnType<typeof lightValue>;
    const y = b as ReturnType<typeof lightValue>;
    // 색은 기기 색역에 따라 변환 오차가 있어 비교하지 않는다.
    return x.on === y.on && (!x.on || near(x.brightness, y.brightness, 2));
  }
  return a === b;
}

function describePatch(p: LightPatch): string {
  if (p.on === false) return 'off';
  const parts: string[] = [];
  if (p.brightness !== undefined) parts.push(`${Math.round(p.brightness)}%`);
  if (p.color !== undefined) parts.push(p.color.toUpperCase());
  return parts.length ? parts.join(' · ') : 'on';
}

function describeComputerAction(a: Exclude<Action, { type: 'light.set' | 'hue.scene' }>): string {
  switch (a.type) {
    case 'audio.setOutput':
      return a.outputName;
    case 'audio.setVolume':
      return `${Math.round(a.volume)}%`;
    case 'audio.setMute':
    case 'mic.setMute':
      return a.muted ? 'on' : 'off';
    case 'app.launch':
      return a.appName;
  }
}
