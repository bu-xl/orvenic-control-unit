import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Plus, Trash2 } from 'lucide-react-native';
import type { AllowedApp, AppSignal, Automation, Computer } from '@orvenic/protocol';
import { Btn, c, Card, Icon, radius, Row, styles as s, Switch, useUi } from './ui';

// 자동화: "이 PC에서 [앱]을 [재생할 때] → [프리셋] 실행, [시간대]". 실행은 PC 프로그램이 한다(폰이 꺼져 있어도).

const SIGNALS: AppSignal[] = ['play', 'pause', 'open', 'close'];
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

function Chip({ text, on, onPress }: { text: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ checked: on }} onPress={onPress} style={[st.chip, on && st.chipOn]}>
      <Text style={[s.sub, on && { color: c.text, fontWeight: '600' }]}>{text}</Text>
    </Pressable>
  );
}

function Editor({ initial, apps, onDone }: { initial: Automation; apps: AllowedApp[]; onDone: () => void }) {
  const { app, state, tr } = useUi();
  const [draft, setDraft] = useState(initial);
  const [from, setFrom] = useState(initial.window?.from ?? '');
  const [to, setTo] = useState(initial.window?.to ?? '');
  const [error, setError] = useState(false);
  const timed = from !== '' || to !== '';
  const save = () => {
    if (timed && !(HHMM.test(from) && HHMM.test(to))) return setError(true);
    app.saveAutomation({ ...draft, window: timed ? { from, to } : null });
    onDone();
  };
  return (
    <View style={{ gap: 6 }}>
      <Text style={s.sub}>{tr('auto.app')}</Text>
      <View style={st.chips}>
        {apps.map((a) => (
          <Chip key={a.id} text={a.name} on={draft.appId === a.id} onPress={() => setDraft({ ...draft, appId: a.id })} />
        ))}
      </View>
      <Text style={s.sub}>{tr('auto.when')}</Text>
      <View style={st.chips}>
        {SIGNALS.map((sig) => (
          <Chip key={sig} text={tr(`auto.signal.${sig}`)} on={draft.on === sig} onPress={() => setDraft({ ...draft, on: sig })} />
        ))}
      </View>
      <Text style={s.sub}>{tr('auto.run')}</Text>
      <View style={st.chips}>
        {state.data.presets.map((p) => (
          <Chip key={p.id} text={p.name} on={draft.presetId === p.id} onPress={() => setDraft({ ...draft, presetId: p.id })} />
        ))}
      </View>
      <Text style={s.sub}>{tr('auto.time')}</Text>
      <Row style={{ gap: 8, justifyContent: 'flex-start' }}>
        <TextInput style={st.input} value={from} onChangeText={(v) => (setFrom(v), setError(false))} placeholder="21:00" placeholderTextColor={c.text3} keyboardType="numbers-and-punctuation" maxLength={5} accessibilityLabel={`${tr('auto.time')} from`} />
        <Text style={s.body}>~</Text>
        <TextInput style={st.input} value={to} onChangeText={(v) => (setTo(v), setError(false))} placeholder="02:00" placeholderTextColor={c.text3} keyboardType="numbers-and-punctuation" maxLength={5} accessibilityLabel={`${tr('auto.time')} to`} />
        {timed && <Btn onPress={() => (setFrom(''), setTo(''), setError(false))}>{tr('auto.always')}</Btn>}
      </Row>
      {error && <Text style={s.error}>{tr('auto.badTime')}</Text>}
      <Row style={{ gap: 8, justifyContent: 'flex-end', marginTop: 6 }}>
        <Btn onPress={onDone}>{tr('auto.cancel')}</Btn>
        <Btn primary onPress={save}>
          {tr('auto.save')}
        </Btn>
      </Row>
    </View>
  );
}

export function Automations({ pc, apps }: { pc: Computer; apps: AllowedApp[] }) {
  const { app, state, tr } = useUi();
  const [editing, setEditing] = useState<Automation | null>(null);
  const mine = state.data.automations.filter((a) => a.computerId === pc.id);
  const presets = state.data.presets;
  const firstApp = apps[0];
  const firstPreset = presets[0];
  const add = () => {
    if (firstApp && firstPreset) setEditing({ id: app.newAutomationId(), enabled: true, computerId: pc.id, appId: firstApp.id, on: 'play', window: null, presetId: firstPreset.id });
  };
  const ready = Boolean(firstApp && firstPreset);

  return (
    <Card
      title={tr('auto.title')}
      aside={
        ready && !editing ? (
          <Btn label={tr('auto.add')} onPress={add}>
            <Icon of={Plus} size={18} />
          </Btn>
        ) : undefined
      }
    >
      <Text style={s.hint}>{ready ? tr('auto.hint') : tr('auto.needs')}</Text>
      {editing && !mine.some((a) => a.id === editing.id) && <Editor initial={editing} apps={apps} onDone={() => setEditing(null)} />}
      {mine.map((a, i) => {
        if (editing?.id === a.id) return <Editor key={a.id} initial={a} apps={apps} onDone={() => setEditing(null)} />;
        const appName = apps.find((x) => x.id === a.appId)?.name ?? '—';
        const presetName = presets.find((p) => p.id === a.presetId)?.name ?? '—';
        const time = a.window ? tr('auto.timeRange', { from: a.window.from, to: a.window.to }) : tr('auto.always');
        return (
          <View key={a.id}>
            {i > 0 && <View style={s.divider} />}
            <Row>
              <Pressable style={{ flex: 1, paddingVertical: 6 }} onPress={() => setEditing(a)} accessibilityRole="button">
                <Text style={s.body}>
                  {appName} · {tr(`auto.signal.${a.on}`)}
                </Text>
                <Text style={s.meta}>
                  → {presetName} · {time}
                </Text>
              </Pressable>
              <Switch on={a.enabled} label={`${appName} ${tr(`auto.signal.${a.on}`)}`} onToggle={() => app.saveAutomation({ ...a, enabled: !a.enabled })} />
              <Btn label={tr('auto.delete')} onPress={() => app.removeAutomation(a.id)}>
                <Icon of={Trash2} size={16} />
              </Btn>
            </Row>
          </View>
        );
      })}
    </Card>
  );
}

const st = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 4 },
  chip: { paddingHorizontal: 12, minHeight: 36, justifyContent: 'center', borderRadius: radius.ctrl, backgroundColor: c.fill },
  chipOn: { backgroundColor: c.fillStrong, borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(245,158,11,0.55)' },
  input: { color: c.text, fontSize: 16, minHeight: 44, width: 84, paddingHorizontal: 12, borderRadius: radius.ctrl, backgroundColor: 'rgba(0,0,0,0.25)', textAlign: 'center' },
});
