/** 모바일 다섯 화면: 홈, 컴퓨터, 조명, 프리셋 편집, 설정 */
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { AppWindow, ArrowDown, LayoutGrid, ArrowUp, ChevronRight, Globe, Headphones, Mic, MicOff, Play, Plus, RefreshCw, Speaker, Trash2, Tv, Undo2, Volume2, VolumeX, type LucideIcon } from 'lucide-react-native';
import { actionLabel, canShowAd, effectiveTier, groupSummary, isRetryable, PRESET_ICONS, timeLabel, type MessageKey } from '@orvenic/core';
import type { Action, AudioOutput, Computer, Light, Preset, Run } from '@orvenic/protocol';
import { brand, tone } from '@orvenic/ui-tokens';
import { Banner } from './ads';
import { Btn, c, Card, Icon, ItemStatusLabel, presetIcon, radius, ReasonLine, Row, Slider, Status, styles as s, Switch, useUi } from './ui';

const OUTPUT_ICON: Record<AudioOutput['kind'], LucideIcon> = { speaker: Speaker, headset: Headphones, hdmi: Tv, other: Volume2 };
/** 조명 색 견본. 실제 조명이 잘 내는 색 위주(전구색·주광색·앰버·노을·바다·숲·라벤더·장미). */
const LIGHT_COLORS = ['#FFD3A0', '#F4F1FF', '#F59E0B', '#FF6B4A', '#3E8BFF', '#3CCB7F', '#A98BFF', '#FF5C8A'] as const;

function Head({ title, aside }: { title: string; aside?: React.ReactNode }) {
  return (
    <View style={st.head}>
      <Text style={s.h1} accessibilityRole="header">
        {title}
      </Text>
      {aside}
    </View>
  );
}

function ComputerPicker() {
  const { app, state, tr } = useUi();
  const { computers, settings } = state.data;
  if (computers.length < 2) return null;
  return (
    <View style={st.picker} accessibilityRole="tablist">
      {computers.map((pc) => {
        const live = state.computerStates[pc.id];
        const on = pc.id === settings.selectedComputerId;
        return (
          <Pressable key={pc.id} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => app.selectComputer(pc.id)} style={[st.pick, on && st.pickOn]}>
            <Text style={[st.pickName, on && { color: c.text }]} numberOfLines={1}>
              {pc.name}
            </Text>
            <Status tone={live?.online ? 'ok' : 'muted'}>{tr(live?.online ? 'conn.connected' : 'conn.disconnected')}</Status>
          </Pressable>
        );
      })}
    </View>
  );
}

export const selectedComputer = (computers: Computer[], id: string | null) => computers.find((pc) => pc.id === id) ?? computers[0];

// ── 홈 ──────────────────────────────────────────────────────────────────

function Pad({ preset, size }: { preset: Preset; size: number }) {
  const { app, state, tr } = useUi();
  const running = state.runningPresetIds.includes(preset.id);
  const last = state.data.runs.find((r) => r.presetId === preset.id);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={preset.name}
      accessibilityHint={tr('home.edit')}
      onPress={() => void app.runPreset(preset.id)}
      onLongPress={() => app.startDraft(preset.id)}
      style={({ pressed }) => [st.pad, { width: size }, running && { borderColor: 'rgba(245,158,11,0.6)' }, pressed && { transform: [{ scale: 0.97 }] }]}
    >
      <View style={st.padIcon}>
        <Icon of={presetIcon(preset.icon)} size={20} color={brand.accentBright} />
      </View>
      <Text style={st.padName} numberOfLines={2}>
        {preset.name}
      </Text>
      <View style={{ minHeight: 16 }}>{running ? <Status tone="info">{tr('status.running')}</Status> : last ? <ItemStatusLabel status={last.status} /> : null}</View>
    </Pressable>
  );
}

const HEX = /\s*·?\s*(#[0-9A-F]{6})/i;
export function RunCard({ run }: { run: Run }) {
  const { app, tr, locale } = useUi();
  const busy = run.status === 'running';
  return (
    <Card
      title={
        <Text style={s.cardTitle}>
          {run.presetName} <Text style={s.meta}>{timeLabel(locale, run.startedAt)}</Text>
        </Text>
      }
      aside={<ItemStatusLabel status={run.status} />}
    >
      {run.items.map((item, i) => {
        const color = HEX.exec(item.detail)?.[1];
        const detail = color ? item.detail.replace(HEX, '').trim() || tr('lights.color') : item.detail;
        return (
          <View key={item.key}>
            {i > 0 && <View style={s.divider} />}
            <Row style={{ minHeight: 44 }}>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  {color && <View style={[s.swatch, { backgroundColor: color }]} />}
                  <Text style={s.body}>{actionLabel(locale, item.actionType, detail)}</Text>
                  <Text style={s.meta}>{item.targetName}</Text>
                </View>
                <ReasonLine reason={item.reason} />
                {item.notes.map((n) => (
                  <ReasonLine key={n} reason={n} />
                ))}
              </View>
              <ItemStatusLabel status={item.status} />
            </Row>
          </View>
        );
      })}
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
        {!busy && run.items.some(isRetryable) && (
          <Btn primary onPress={() => void app.retryFailed(run.id)}>
            <Icon of={RefreshCw} size={15} color={brand.onAccent} />
            <Text style={[s.btnText, { color: brand.onAccent }]}>{tr('home.retryFailed')}</Text>
          </Btn>
        )}
        {!busy && run.undoneAt === undefined && run.items.some((i) => i.undo) && (
          <Btn onPress={() => void app.requestUndo(run.id)}>
            <Icon of={Undo2} size={15} />
            <Text style={s.btnText}>{tr('home.undo')}</Text>
          </Btn>
        )}
        {run.undoneAt !== undefined && <Text style={s.meta}>{tr('home.undone')}</Text>}
      </View>
    </Card>
  );
}

export function Home({ width, onDeck }: { width: number; onDeck: () => void }) {
  const { app, state, tr, layout } = useUi();
  const { presets, computers, settings } = state.data;
  const pc = selectedComputer(computers, settings.selectedComputerId);
  const live = pc ? state.computerStates[pc.id] : undefined;
  const page = presets.filter((p) => p.page === state.page).sort((a, b) => a.order - b.order);
  const run = state.data.runs.find((r) => r.id === state.lastRunId) ?? state.data.runs[0];
  // 키 폭 = (폭 − 간격) / 열 수로 줄을 꽉 채운다. 열 수는 화면 폭·글자 크기로 정한다(layoutFor).
  const gap = 10;
  const size = Math.floor((width - gap * (layout.columns - 1)) / layout.columns);
  const add = () => {
    const result = app.startDraft();
    if (!result.ok) app.openSheet({ kind: 'paywall', reason: result.reason });
  };
  return (
    <>
      <Head
        title={tr('tab.home')}
        aside={
          <Row>
            <Btn label={tr('deck.open')} onPress={onDeck}>
              <Icon of={LayoutGrid} size={18} />
            </Btn>
            <Btn label={tr('home.addPreset')} onPress={add}>
              <Icon of={Plus} size={18} />
            </Btn>
          </Row>
        }
      />
      <ComputerPicker />
      {pc && live?.state && (
        <View style={st.quick}>
          <Btn label={tr('computers.mute')} pressed={live.state.muted} disabled={!live.online} onPress={() => void app.setMuted(pc.id, !live.state!.muted)} style={{ flex: 1 }}>
            <Icon of={live.state.muted ? VolumeX : Volume2} size={17} />
            <Text style={s.btnText}>{tr('computers.mute')}</Text>
          </Btn>
          {live.state.micMuted !== null && (
            <Btn label={tr('computers.mic')} pressed={live.state.micMuted} disabled={!live.online} onPress={() => void app.setMicMuted(pc.id, !live.state!.micMuted)} style={{ flex: 1 }}>
              <Icon of={live.state.micMuted ? MicOff : Mic} size={17} />
              <Text style={s.btnText}>{tr('computers.mic')}</Text>
            </Btn>
          )}
        </View>
      )}
      {computers.length === 0 && <Text style={s.hint}>{tr('home.noComputer')}</Text>}
      {page.length === 0 ? (
        <Pressable onPress={add} style={st.empty} accessibilityRole="button">
          <Icon of={Plus} size={20} color={brand.accentBright} />
          <Text style={s.sub}>{tr('home.empty')}</Text>
        </Pressable>
      ) : (
        <View style={[st.grid, { gap }]}>
          {page.map((p) => (
            <Pad key={p.id} preset={p} size={size} />
          ))}
        </View>
      )}
      {run && <RunCard run={run} />}
      {canShowAd({ kind: 'banner', screen: 'home', tier: effectiveTier(state.entitlement, Date.now()), surface: 'mobile', userInitiated: false, runActive: state.runningPresetIds.length > 0 }) && <Banner />}
    </>
  );
}

// ── 컴퓨터 ──────────────────────────────────────────────────────────────

export function Computers() {
  const { app, state, tr, locale } = useUi();
  const pc = selectedComputer(state.data.computers, state.data.settings.selectedComputerId);
  if (!pc) {
    return (
      <>
        <Head title={tr('tab.computers')} />
        <Text style={s.hint}>{tr('computers.empty')}</Text>
        <Btn primary onPress={() => app.openSheet({ kind: 'pairing' })}>
          {tr('computers.add')}
        </Btn>
      </>
    );
  }
  const live = state.computerStates[pc.id];
  const st8 = live?.state;
  const offline = !live?.online;
  return (
    <>
      <Head title={pc.name} aside={<Status tone={offline ? 'err' : 'ok'}>{tr(offline ? 'conn.disconnected' : 'conn.connected')}</Status>} />
      <ComputerPicker />
      {offline && <Text style={s.hint}>{live?.checkedAt ? tr('conn.lastChecked', { time: timeLabel(locale, live.checkedAt) }) : tr('conn.never')}</Text>}
      {st8 && (
        <>
          <Card title={tr('computers.output')}>
            {st8.outputs.map((o) => {
              const current = o.id === st8.defaultOutputId;
              return (
                <Pressable
                  key={o.id}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: current, disabled: offline || !o.connected || !st8.canSwitchOutput }}
                  disabled={offline || !o.connected || !st8.canSwitchOutput}
                  onPress={() => void app.setOutput(pc.id, o.id)}
                  style={[st.output, current && st.outputOn, !o.connected && { opacity: 0.5 }]}
                >
                  <Icon of={OUTPUT_ICON[o.kind]} />
                  <Text style={[s.body, { flex: 1 }]} numberOfLines={1}>
                    {o.name}
                  </Text>
                  {current ? <Status tone="ok">{tr('computers.current')}</Status> : !o.connected ? <Text style={s.meta}>{tr('computers.notConnected')}</Text> : null}
                </Pressable>
              );
            })}
            {!st8.canSwitchOutput && <Text style={s.hint}>{tr('reason.switch_unsupported')}</Text>}
            <Row>
              <Text style={[s.body, { width: 56 }]}>{tr('computers.volume')}</Text>
              <Slider value={st8.volume} label={tr('computers.volume')} disabled={offline} onCommit={(v) => app.setVolume(pc.id, v)} />
              <Text style={[s.meta, { width: 40, textAlign: 'right' }]}>{st8.volume}%</Text>
            </Row>
            <Row>
              <Text style={s.body}>{tr('computers.mute')}</Text>
              <Switch on={st8.muted} label={tr('computers.mute')} disabled={offline} onToggle={() => void app.setMuted(pc.id, !st8.muted)} />
            </Row>
            <Row>
              <Text style={s.body}>{tr('computers.mic')}</Text>
              {st8.micMuted === null ? (
                <Text style={s.meta}>{tr('computers.noMic')}</Text>
              ) : (
                <Switch on={st8.micMuted} label={tr('computers.mic')} disabled={offline} onToggle={() => void app.setMicMuted(pc.id, !st8.micMuted)} />
              )}
            </Row>
          </Card>
          <Card title={tr('computers.apps')}>
            {st8.apps.length === 0 && <Text style={s.hint}>{tr('computers.noApps')}</Text>}
            {st8.apps.map((a, i) => (
              <View key={a.id}>
                {i > 0 && <View style={s.divider} />}
                <Row>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                    <Icon of={a.kind === 'url' ? Globe : AppWindow} />
                    <Text style={s.body}>{a.name}</Text>
                  </View>
                  <Btn label={actionLabel(locale, 'app.launch', a.name)} disabled={offline} onPress={() => void app.launchApp(pc.id, a.id)}>
                    <Icon of={Play} size={16} />
                  </Btn>
                </Row>
              </View>
            ))}
          </Card>
        </>
      )}
    </>
  );
}

// ── 조명 ────────────────────────────────────────────────────────────────

function LightCard({ light }: { light: Light }) {
  const { app, state, tr } = useUi();
  const st8 = state.lightStates[light.id];
  const lit = Boolean(st8?.on && st8.reachable);
  const target = { kind: 'light' as const, id: light.id };
  return (
    <Card
      title={
        <View style={{ flex: 1 }}>
          <Text style={s.cardTitle}>{light.name}</Text>
          <Text style={s.meta}>{tr(light.transport === 'ble' ? 'lights.ble' : 'lights.bridge')}</Text>
        </View>
      }
      aside={<Switch on={lit} label={light.name} onToggle={() => void app.setLight(target, { on: !lit })} />}
    >
      {!st8 ? (
        <Status tone="muted">{tr('lights.unknown')}</Status>
      ) : !st8.reachable ? (
        <Status tone="err">{tr('reason.light_unreachable')}</Status>
      ) : (
        <>
          {light.caps.brightness && (
            <Row>
              <Text style={[s.body, { width: 40 }]}>{tr('lights.brightness')}</Text>
              <Slider value={st8.brightness} label={`${light.name} ${tr('lights.brightness')}`} disabled={!lit} onCommit={(v) => app.setLight(target, { brightness: v })} />
              <Text style={[s.meta, { width: 40, textAlign: 'right' }]}>{st8.brightness}%</Text>
            </Row>
          )}
          {light.caps.color ? (
            <View style={st.colors}>
              {LIGHT_COLORS.map((color) => (
                <Pressable
                  key={color}
                  accessibilityRole="button"
                  accessibilityLabel={`${tr('lights.color')} ${color}`}
                  accessibilityState={{ selected: st8.color === color }}
                  hitSlop={6}
                  onPress={() => void app.setLight(target, { on: true, color })}
                  style={[st.colorDot, { backgroundColor: color }, st8.color === color && st.colorDotOn]}
                />
              ))}
            </View>
          ) : (
            <Text style={s.meta}>{tr('reason.color_unsupported')}</Text>
          )}
        </>
      )}
    </Card>
  );
}

export function Lights() {
  const { app, state, tr } = useUi();
  const { lights, groups } = state.data;
  return (
    <>
      <Head
        title={tr('tab.lights')}
        aside={
          <Btn label={tr('lights.add')} onPress={() => app.openSheet({ kind: 'add_light' })}>
            <Icon of={Plus} size={18} />
          </Btn>
        }
      />
      {lights.length === 0 && <Text style={s.hint}>{tr('lights.empty')}</Text>}
      {groups.length > 0 && (
        <Card title={tr('lights.groups')}>
          {groups.map((g, i) => {
            const summary = groupSummary(g, state.lightStates);
            const on = summary === 'all_on' || summary === 'some_on';
            return (
              <View key={g.id}>
                {i > 0 && <View style={s.divider} />}
                <Row>
                  <View>
                    <Text style={s.body}>{g.name}</Text>
                    <Status tone={on ? 'ok' : 'muted'}>{tr(`lights.${summary}`)}</Status>
                  </View>
                  <Switch on={on} label={g.name} onToggle={() => void app.setLight({ kind: 'group', id: g.id }, { on: !on })} />
                </Row>
              </View>
            );
          })}
        </Card>
      )}
      {lights.map((l) => (
        <LightCard key={l.id} light={l} />
      ))}
    </>
  );
}

// ── 프리셋 편집 ──────────────────────────────────────────────────────────

const KINDS: readonly { kind: Action['type']; label: MessageKey }[] = [
  { kind: 'audio.setOutput', label: 'editor.kind.output' },
  { kind: 'audio.setVolume', label: 'editor.kind.volume' },
  { kind: 'audio.setMute', label: 'editor.kind.mute' },
  { kind: 'mic.setMute', label: 'editor.kind.mic' },
  { kind: 'app.launch', label: 'editor.kind.app' },
  { kind: 'light.set', label: 'editor.kind.light' },
];

/** 고른 종류로 기본값이 채워진 동작을 만든다. 대상이 없으면 null(그 종류는 고를 수 없다). */
function defaultAction(kind: Action['type'], ui: ReturnType<typeof useUi>): Action | null {
  const { state } = ui;
  const pc = selectedComputer(state.data.computers, state.data.settings.selectedComputerId);
  const pcState = pc ? state.computerStates[pc.id]?.state : undefined;
  switch (kind) {
    case 'audio.setOutput': {
      const out = pcState?.outputs.find((o) => o.id !== pcState.defaultOutputId) ?? pcState?.outputs[0];
      return pc && out ? { type: kind, computerId: pc.id, outputId: out.id, outputName: out.name } : null;
    }
    case 'audio.setVolume':
      return pc ? { type: kind, computerId: pc.id, volume: 30 } : null;
    case 'audio.setMute':
    case 'mic.setMute':
      return pc ? { type: kind, computerId: pc.id, muted: true } : null;
    case 'app.launch': {
      const a = pcState?.apps[0];
      return pc && a ? { type: kind, computerId: pc.id, appId: a.id, appName: a.name } : null;
    }
    case 'light.set': {
      const g = state.data.groups[0];
      const l = state.data.lights[0];
      const target = g ? { kind: 'group' as const, id: g.id } : l ? { kind: 'light' as const, id: l.id } : null;
      return target ? { type: kind, target, patch: { on: true, brightness: 60 } } : null;
    }
    case 'hue.scene':
      return null;
  }
}

function StepEditor({ action, onChange }: { action: Action; onChange: (a: Action) => void }) {
  const { state, tr } = useUi();
  const pcState = 'computerId' in action ? state.computerStates[action.computerId]?.state : undefined;
  switch (action.type) {
    case 'audio.setOutput':
      return (
        <View style={st.chips}>
          {(pcState?.outputs ?? []).map((o) => (
            <Chip key={o.id} on={o.id === action.outputId} onPress={() => onChange({ ...action, outputId: o.id, outputName: o.name })} text={o.name} />
          ))}
        </View>
      );
    case 'audio.setVolume':
      return (
        <Row>
          <Slider value={action.volume} label={tr('computers.volume')} onCommit={async (v) => onChange({ ...action, volume: v })} />
          <Text style={[s.meta, { width: 40, textAlign: 'right' }]}>{action.volume}%</Text>
        </Row>
      );
    case 'audio.setMute':
    case 'mic.setMute':
      return (
        <Row>
          <Text style={s.body}>{tr(action.type === 'audio.setMute' ? 'computers.mute' : 'computers.mic')}</Text>
          <Switch on={action.muted} label={tr('editor.power')} onToggle={() => onChange({ ...action, muted: !action.muted })} />
        </Row>
      );
    case 'app.launch':
      return (
        <View style={st.chips}>
          {(pcState?.apps ?? []).map((a) => (
            <Chip key={a.id} on={a.id === action.appId} onPress={() => onChange({ ...action, appId: a.id, appName: a.name })} text={a.name} />
          ))}
        </View>
      );
    case 'light.set': {
      const targets = [...state.data.groups.map((g) => ({ kind: 'group' as const, id: g.id, name: g.name })), ...state.data.lights.map((l) => ({ kind: 'light' as const, id: l.id, name: l.name }))];
      return (
        <>
          <View style={st.chips}>
            {targets.map((t) => (
              <Chip key={t.id} on={t.id === action.target.id} onPress={() => onChange({ ...action, target: { kind: t.kind, id: t.id } })} text={t.name} />
            ))}
          </View>
          <Row>
            <Text style={s.body}>{tr('editor.power')}</Text>
            <Switch on={action.patch.on !== false} label={tr('editor.power')} onToggle={() => onChange({ ...action, patch: { ...action.patch, on: action.patch.on === false } })} />
          </Row>
          {action.patch.on !== false && (
            <>
              <Row>
                <Slider value={action.patch.brightness ?? 100} label={tr('lights.brightness')} onCommit={async (v) => onChange({ ...action, patch: { ...action.patch, brightness: v } })} />
                <Text style={[s.meta, { width: 40, textAlign: 'right' }]}>{action.patch.brightness ?? 100}%</Text>
              </Row>
              <View style={st.colors}>
                {LIGHT_COLORS.map((color) => (
                  <Pressable
                    key={color}
                    accessibilityRole="button"
                    accessibilityLabel={`${tr('lights.color')} ${color}`}
                    accessibilityState={{ selected: action.patch.color === color }}
                    onPress={() => onChange({ ...action, patch: { ...action.patch, color: action.patch.color === color ? undefined : color } })}
                    style={[st.colorDot, { backgroundColor: color }, action.patch.color === color && st.colorDotOn]}
                  />
                ))}
              </View>
            </>
          )}
        </>
      );
    }
    case 'hue.scene':
      return <Text style={s.meta}>{action.sceneName}</Text>;
  }
}

function Chip({ text, on, onPress }: { text: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ checked: on }} onPress={onPress} style={[st.chip, on && st.chipOn]}>
      <Text style={[s.sub, on && { color: c.text, fontWeight: '600' }]}>{text}</Text>
    </Pressable>
  );
}

export function Editor() {
  const ui = useUi();
  const { app, state, tr, locale } = ui;
  const draft = state.draft;
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState(false);
  if (!draft) return null;
  const preset = draft.id ? state.data.presets.find((p) => p.id === draft.id) : undefined;
  const save = () => {
    const result = app.saveDraft();
    if (result.ok) return;
    if (result.reason === 'invalid') setError(true);
    else app.openSheet({ kind: 'paywall', reason: result.reason });
  };
  return (
    <>
      <Head title={tr(draft.id ? 'editor.edit' : 'editor.new')} />
      <Card>
        <Text style={s.meta}>{tr('editor.name')}</Text>
        <TextInput
          value={draft.name}
          onChangeText={(name) => app.updateDraft({ name })}
          placeholder={tr('editor.namePlaceholder')}
          placeholderTextColor={c.text3}
          maxLength={40}
          style={st.input}
          accessibilityLabel={tr('editor.name')}
        />
        <Text style={[s.meta, { marginTop: 10 }]}>{tr('editor.icon')}</Text>
        <View style={st.chips}>
          {PRESET_ICONS.map((name) => (
            <Pressable
              key={name}
              accessibilityRole="radio"
              accessibilityLabel={name}
              accessibilityState={{ checked: draft.icon === name }}
              onPress={() => app.updateDraft({ icon: name })}
              style={[st.iconPick, draft.icon === name && st.chipOn]}
            >
              <Icon of={presetIcon(name)} size={18} color={draft.icon === name ? brand.accentBright : c.text2} />
            </Pressable>
          ))}
        </View>
      </Card>

      <Text style={[s.cardTitle, { marginBottom: 8 }]}>{tr('editor.steps')}</Text>
      {draft.steps.length === 0 && <Text style={s.hint}>{tr('editor.noSteps')}</Text>}
      {draft.steps.map((step, i) => (
        <Card
          key={step.id}
          title={<Text style={[s.cardTitle, { flex: 1 }]}>{actionLabel(locale, step.action.type, summary(step.action))}</Text>}
          aside={
            <View style={{ flexDirection: 'row', gap: 6 }}>
              <Btn label={tr('editor.moveUp')} disabled={i === 0} onPress={() => app.moveStep(step.id, -1)}>
                <Icon of={ArrowUp} size={16} />
              </Btn>
              <Btn label={tr('editor.moveDown')} disabled={i === draft.steps.length - 1} onPress={() => app.moveStep(step.id, 1)}>
                <Icon of={ArrowDown} size={16} />
              </Btn>
              <Btn label={tr('editor.remove')} onPress={() => app.removeStep(step.id)}>
                <Icon of={Trash2} size={16} />
              </Btn>
            </View>
          }
        >
          <StepEditor action={step.action} onChange={(action) => app.updateStep(step.id, { action })} />
          <Row>
            <Text style={s.sub}>{tr('editor.requiresPrevious')}</Text>
            <Switch on={step.requiresPrevious} label={tr('editor.requiresPrevious')} disabled={i === 0} onToggle={() => app.updateStep(step.id, { requiresPrevious: !step.requiresPrevious })} />
          </Row>
          <Btn onPress={() => void app.testStep(step.id)}>{tr('editor.test')}</Btn>
        </Card>
      ))}

      {picking ? (
        <Card title={tr('editor.addStep')}>
          {KINDS.map(({ kind, label }) => {
            const action = defaultAction(kind, ui);
            return (
              <Pressable
                key={kind}
                accessibilityRole="button"
                disabled={!action}
                onPress={() => {
                  if (!action) return;
                  app.addStep(action);
                  setPicking(false);
                }}
                style={[st.listItem, !action && { opacity: 0.4 }]}
              >
                <Text style={s.body}>{tr(label)}</Text>
                <Icon of={ChevronRight} size={16} color={c.text3} />
              </Pressable>
            );
          })}
        </Card>
      ) : (
        <Btn onPress={() => setPicking(true)} style={{ marginBottom: 12 }}>
          <Icon of={Plus} size={16} />
          <Text style={s.btnText}>{tr('editor.addStep')}</Text>
        </Btn>
      )}

      {preset && state.data.computers.length > 0 && (
        <Card>
          {state.data.computers.map((pc) => (
            <Row key={pc.id}>
              <View style={{ flex: 1 }}>
                <Text style={s.body}>{tr('editor.favoriteOn', { name: pc.name })}</Text>
                {state.favoritesSync[pc.id] === 'pending' && <Text style={s.meta}>{tr('editor.syncPending', { name: pc.name })}</Text>}
              </View>
              <Switch on={preset.favoriteOn.includes(pc.id)} label={tr('editor.favoriteOn', { name: pc.name })} onToggle={() => app.toggleFavorite(preset.id, pc.id)} />
            </Row>
          ))}
        </Card>
      )}

      {error && <Text style={s.error}>{tr('editor.invalid')}</Text>}
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Btn primary onPress={save} style={{ flex: 1 }}>
          {tr('editor.save')}
        </Btn>
        <Btn onPress={() => app.discardDraft()} style={{ flex: 1 }}>
          {tr('editor.cancel')}
        </Btn>
      </View>
      {preset && (
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
          <Btn
            onPress={() => {
              const result = app.duplicatePreset(preset.id);
              if (!result.ok) app.openSheet({ kind: 'paywall', reason: result.reason });
            }}
            style={{ flex: 1 }}
          >
            {tr('editor.duplicate')}
          </Btn>
          <Btn
            onPress={() => {
              app.deletePreset(preset.id);
              app.discardDraft();
            }}
            style={{ flex: 1 }}
          >
            <Text style={[s.btnText, { color: tone.err }]}>{tr('editor.delete')}</Text>
          </Btn>
        </View>
      )}
    </>
  );
}

function summary(action: Action): string {
  switch (action.type) {
    case 'audio.setOutput':
      return action.outputName;
    case 'audio.setVolume':
      return `${action.volume}%`;
    case 'audio.setMute':
    case 'mic.setMute':
      return action.muted ? 'on' : 'off';
    case 'app.launch':
      return action.appName;
    case 'light.set':
      return action.patch.on === false ? 'off' : `${action.patch.brightness ?? 100}%`;
    case 'hue.scene':
      return action.sceneName;
  }
}

// ── 설정 ────────────────────────────────────────────────────────────────

export function Settings() {
  const { app, state, backend, tr, setDemoMode } = useUi();
  const { computers, lights, settings } = state.data;
  const tier = effectiveTier(state.entitlement, Date.now());
  const link = (label: MessageKey, onPress: () => void, value?: string) => (
    <Pressable accessibilityRole="button" onPress={onPress} style={st.listItem}>
      <Text style={s.body}>{tr(label)}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        {value && <Text style={s.meta}>{value}</Text>}
        <Icon of={ChevronRight} size={16} color={c.text3} />
      </View>
    </Pressable>
  );
  return (
    <>
      <Head title={tr('tab.settings')} />
      <Card title={tr('settings.devices')}>
        {computers.map((pc) => (
          <Row key={pc.id}>
            <View style={{ flex: 1 }}>
              <Text style={s.body}>{pc.name}</Text>
              <Text style={s.meta}>{pc.platform === 'windows' ? 'Windows' : 'Mac'}</Text>
            </View>
            <Btn
              onPress={() => {
                void backend.unpair(pc.id);
                app.removeComputer(pc.id);
              }}
            >
              {tr('settings.unpair')}
            </Btn>
          </Row>
        ))}
        {lights.map((l) => (
          <Row key={l.id}>
            <View style={{ flex: 1 }}>
              <Text style={s.body}>{l.name}</Text>
              <Text style={s.meta}>{tr(l.transport === 'ble' ? 'lights.ble' : 'lights.bridge')}</Text>
            </View>
            <Btn onPress={() => app.removeLight(l.id)}>{tr('settings.remove')}</Btn>
          </Row>
        ))}
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
          <Btn onPress={() => app.openSheet({ kind: 'pairing' })} style={{ flex: 1 }}>
            {tr('settings.addComputer')}
          </Btn>
          <Btn onPress={() => app.openSheet({ kind: 'add_light' })} style={{ flex: 1 }}>
            {tr('settings.addLight')}
          </Btn>
        </View>
      </Card>
      {lights.some((l) => l.transport === 'ble') && (
        <Card>
          <Row>
            <Text style={s.body}>{tr('settings.bleHost')}</Text>
            <Switch
              on={settings.bleHostPhoneId === backend.phoneId}
              label={tr('settings.bleHostThis')}
              onToggle={() => app.setBleHost(settings.bleHostPhoneId === backend.phoneId ? null : backend.phoneId)}
            />
          </Row>
          <Text style={s.meta}>{tr('settings.bleHostThis')}</Text>
        </Card>
      )}
      <Card>
        {link('settings.plan', () => app.openSheet({ kind: 'paywall', reason: null }), tr(`paywall.${tier}`))}
        <View style={s.divider} />
        {link('settings.account', () => app.openSheet({ kind: 'account' }))}
        <View style={s.divider} />
        {link('settings.history', () => app.openSheet({ kind: 'history' }))}
        <View style={s.divider} />
        {link('settings.backup', () => app.openSheet({ kind: 'backup' }))}
        {backend.demo && (
          <>
            <View style={s.divider} />
            {link('settings.demoSituations', () => app.openSheet({ kind: 'demo' }))}
          </>
        )}
      </Card>
      {Platform.OS !== 'web' && (
        <Card>
          <Row>
            <View style={{ flex: 1 }}>
              <Text style={s.body}>{tr('settings.demo')}</Text>
              <Text style={s.meta}>{tr('settings.demoHint')}</Text>
            </View>
            <Switch on={backend.kind === 'demo'} label={tr('settings.demo')} onToggle={() => setDemoMode(backend.kind !== 'demo')} />
          </Row>
        </Card>
      )}
      <Card>
        <Row>
          <Text style={s.body}>{tr('settings.language')}</Text>
          <View style={st.segment}>
            {(['ko', 'en'] as const).map((id) => (
              <Pressable key={id} accessibilityRole="radio" accessibilityState={{ checked: settings.locale === id }} onPress={() => app.setLocale(id)} style={[st.segBtn, settings.locale === id && st.chipOn]}>
                <Text style={[s.sub, settings.locale === id && { color: c.text, fontWeight: '600' }]}>{id === 'ko' ? '한국어' : 'English'}</Text>
              </Pressable>
            ))}
          </View>
        </Row>
      </Card>
    </>
  );
}

const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14, minHeight: 44 },
  picker: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  pick: { flex: 1, padding: 10, borderRadius: radius.ctrl, backgroundColor: c.fill, gap: 4, borderWidth: StyleSheet.hairlineWidth, borderColor: c.line },
  pickOn: { backgroundColor: c.fillStrong, borderColor: c.lineTop },
  pickName: { color: c.text2, fontSize: 14, fontWeight: '600' },
  quick: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: 14 },
  pad: {
    aspectRatio: 1.3,
    padding: 12,
    borderRadius: radius.pad,
    justifyContent: 'space-between',
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.line,
    borderTopColor: c.lineTop,
  },
  padIcon: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: c.fill },
  padName: { color: c.text, fontSize: 15, fontWeight: '650' as '600', lineHeight: 20 },
  empty: { padding: 18, borderRadius: radius.pad, borderWidth: 1, borderStyle: 'dashed', borderColor: c.lineTop, alignItems: 'center', gap: 8, marginBottom: 14 },
  output: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: radius.ctrl, backgroundColor: c.fill, marginBottom: 6, minHeight: 48 },
  outputOn: { backgroundColor: c.fillStrong, borderWidth: StyleSheet.hairlineWidth, borderColor: c.lineTop },
  colors: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, paddingVertical: 8 },
  colorDot: { width: 30, height: 30, borderRadius: 15, borderWidth: 2, borderColor: 'transparent' },
  colorDotOn: { borderColor: '#FFFFFF' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 6 },
  chip: { paddingHorizontal: 12, minHeight: 36, justifyContent: 'center', borderRadius: radius.ctrl, backgroundColor: c.fill },
  chipOn: { backgroundColor: c.fillStrong, borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(245,158,11,0.55)' },
  iconPick: { width: 44, height: 44, borderRadius: radius.ctrl, alignItems: 'center', justifyContent: 'center', backgroundColor: c.fill },
  input: { color: c.text, fontSize: 16, minHeight: 44, paddingHorizontal: 12, borderRadius: radius.ctrl, backgroundColor: 'rgba(0,0,0,0.25)', marginTop: 6 },
  listItem: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48 },
  segment: { flexDirection: 'row', borderRadius: radius.ctrl, backgroundColor: c.fill, padding: 2 },
  segBtn: { paddingHorizontal: 12, minHeight: 34, justifyContent: 'center', borderRadius: 8 },
});
