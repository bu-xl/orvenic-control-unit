import type { Light, LightGroup, LightState, Preset } from '@orvenic/protocol';

export type MergeVerdict = 'same' | 'ask' | 'different';

const norm = (s: string | undefined) => (s ?? '').toLowerCase().replace(/[^0-9a-z가-힣]/g, '');

/**
 * BLE와 Bridge에 같은 조명이 동시에 보일 때의 판정.
 * - same: 신뢰할 수 있는 식별자가 일치 → 자동 병합
 * - ask: 이름(과 모델)만 같음 → 사용자에게 같은 조명인지 묻는다
 */
export function compareLights(a: Light, b: Light): MergeVerdict {
  if (a.transport === b.transport) {
    return a.remoteId === b.remoteId && a.bridgeId === b.bridgeId ? 'same' : 'different';
  }
  if (a.aliases?.includes(b.remoteId) || b.aliases?.includes(a.remoteId)) return 'same';
  if (a.uniqueId && b.uniqueId) return norm(a.uniqueId) === norm(b.uniqueId) ? 'same' : 'different';
  if (norm(a.name) !== '' && norm(a.name) === norm(b.name) && (!a.model || !b.model || norm(a.model) === norm(b.model))) {
    return 'ask';
  }
  return 'different';
}

export function findDuplicates(existing: Light[], incoming: Light): { same: Light | undefined; ask: Light[] } {
  return {
    same: existing.find((l) => compareLights(l, incoming) === 'same'),
    ask: existing.filter((l) => compareLights(l, incoming) === 'ask'),
  };
}

/**
 * drop을 keep에 합친다. keep의 연결 경로가 대표 경로로 남고, 그룹과 프리셋이 가리키던 drop은 keep으로 바뀐다.
 * 페어링 정보는 건드리지 않는다.
 */
export function mergeLights<T extends { lights: Light[]; groups: LightGroup[]; presets: Preset[] }>(data: T, keepId: string, drop: Light): T {
  const remap = (id: string) => (id === drop.id ? keepId : id);
  return {
    ...data,
    lights: data.lights
      .filter((l) => l.id !== drop.id)
      .map((l) => (l.id === keepId ? { ...l, aliases: [...new Set([...(l.aliases ?? []), drop.remoteId])] } : l)),
    groups: data.groups.map((g) => ({ ...g, lightIds: [...new Set(g.lightIds.map(remap))] })),
    presets: data.presets.map((p) => ({
      ...p,
      steps: p.steps.map((s) =>
        s.action.type === 'light.set' && s.action.target.kind === 'light'
          ? { ...s, action: { ...s.action, target: { kind: 'light' as const, id: remap(s.action.target.id) } } }
          : s,
      ),
    })),
  };
}

export type GroupSummary = 'all_on' | 'some_on' | 'all_off' | 'unknown';

/** 하나라도 상태를 모르면 `상태 미확인`. 추측해서 켜짐·꺼짐으로 표시하지 않는다. */
export function groupSummary(group: LightGroup, states: Record<string, LightState | undefined>): GroupSummary {
  if (group.lightIds.length === 0) return 'unknown';
  const known = group.lightIds.map((id) => states[id]);
  if (known.some((s) => !s || !s.reachable)) return 'unknown';
  const on = known.filter((s) => s!.on).length;
  return on === 0 ? 'all_off' : on === known.length ? 'all_on' : 'some_on';
}
