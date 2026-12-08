import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useKeepAwake } from 'expo-keep-awake';
import * as Haptics from 'expo-haptics';
import { Lightbulb, LightbulbOff, Mic, MicOff, Volume1, Volume2, VolumeX, X, type LucideIcon } from 'lucide-react-native';
import { groupSummary } from '@orvenic/core';
import { brand } from '@orvenic/ui-tokens';
import { selectedComputer } from './screens';
import { c, Icon, presetIcon, radius, styles as s, useUi } from './ui';

// 덱 모드: 탭바 없이 큰 키만 깔아 둔다(책상 위에 세워 두는 용도). 켜 둔 동안 화면이 꺼지지 않는다.
// 세로는 3열, 가로는 키가 120pt 아래로 줄지 않는 선에서 열을 늘린다.

const GAP = 10;
const VOLUME_STEP = 10;

interface KeyProps {
  icon: LucideIcon;
  label: string;
  sub?: string;
  on?: boolean;
  disabled?: boolean;
  size: number;
  onPress: () => void;
}

function Key({ icon, label, sub, on, disabled, size, onPress }: KeyProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={sub ? `${label}, ${sub}` : label}
      accessibilityState={{ disabled, selected: on }}
      disabled={disabled}
      onPress={() => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onPress();
      }}
      style={({ pressed }) => [
        st.key,
        { width: size, height: size },
        on && st.keyOn,
        disabled && { opacity: 0.4 },
        pressed && { transform: [{ scale: 0.97 }] },
      ]}
    >
      <Icon of={icon} size={Math.round(size * 0.24)} color={on ? brand.accentBright : c.text} />
      <Text style={st.keyLabel} numberOfLines={2}>
        {label}
      </Text>
      {sub ? (
        <Text style={s.meta} numberOfLines={1}>
          {sub}
        </Text>
      ) : null}
    </Pressable>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: 8 }}>
      <Text style={s.sub}>{title}</Text>
      <View style={st.grid}>{children}</View>
    </View>
  );
}

export function Deck({ onClose }: { onClose: () => void }) {
  useKeepAwake();
  const { app, state, tr } = useUi();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const inner = width - insets.left - insets.right - 32;
  const columns = height >= width ? 3 : Math.max(4, Math.floor((inner + GAP) / (120 + GAP)));
  const size = Math.floor((inner - GAP * (columns - 1)) / columns);

  const { presets, computers, lights, groups, settings } = state.data;
  const page = presets.filter((p) => p.page === state.page).sort((a, b) => a.order - b.order);
  const pc = selectedComputer(computers, settings.selectedComputerId);
  const live = pc ? state.computerStates[pc.id] : undefined;
  const pcState = live?.state ?? null;
  const offline = !live?.online || !pcState;

  return (
    <View style={{ flex: 1, paddingTop: insets.top + 8, paddingLeft: insets.left, paddingRight: insets.right }}>
      <View style={st.head}>
        <Text style={s.h1} accessibilityRole="header">{tr('deck.title')}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={tr('common.close')} onPress={onClose} hitSlop={12} style={st.close}>
          <Icon of={X} size={22} />
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 24, gap: 20 }}>
        {page.length > 0 && (
          <Section title={tr('deck.presets')}>
            {page.map((p) => (
              <Key
                key={p.id}
                icon={presetIcon(p.icon)}
                label={p.name}
                sub={state.runningPresetIds.includes(p.id) ? tr('status.running') : undefined}
                on={state.runningPresetIds.includes(p.id)}
                size={size}
                onPress={() => void app.runPreset(p.id)}
              />
            ))}
          </Section>
        )}

        {pc && (
          <Section title={offline ? `${pc.name} · ${tr('deck.offline')}` : pc.name}>
            <Key
              icon={Volume1}
              label={tr('deck.volumeDown')}
              sub={pcState ? `${pcState.volume}%` : undefined}
              disabled={offline}
              size={size}
              onPress={() => pcState && void app.setVolume(pc.id, Math.max(0, pcState.volume - VOLUME_STEP))}
            />
            <Key
              icon={Volume2}
              label={tr('deck.volumeUp')}
              sub={pcState ? `${pcState.volume}%` : undefined}
              disabled={offline}
              size={size}
              onPress={() => pcState && void app.setVolume(pc.id, Math.min(100, pcState.volume + VOLUME_STEP))}
            />
            <Key
              icon={pcState?.muted ? VolumeX : Volume2}
              label={tr('deck.mute')}
              on={pcState?.muted}
              disabled={offline}
              size={size}
              onPress={() => pcState && void app.setMuted(pc.id, !pcState.muted)}
            />
            {pcState?.micMuted !== null && pcState?.micMuted !== undefined && (
              <Key
                icon={pcState.micMuted ? MicOff : Mic}
                label={tr('deck.mic')}
                on={pcState.micMuted}
                disabled={offline}
                size={size}
                onPress={() => void app.setMicMuted(pc.id, !pcState.micMuted)}
              />
            )}
          </Section>
        )}

        {(lights.length > 0 || groups.length > 0) && (
          <Section title={tr('deck.lights')}>
            {groups.map((g) => {
              const lit = groupSummary(g, state.lightStates) !== 'all_off';
              return (
                <Key
                  key={g.id}
                  icon={lit ? Lightbulb : LightbulbOff}
                  label={g.name}
                  on={lit}
                  size={size}
                  onPress={() => void app.setLight({ kind: 'group', id: g.id }, { on: !lit })}
                />
              );
            })}
            {lights.map((l) => {
              const ls = state.lightStates[l.id];
              const lit = Boolean(ls?.on && ls.reachable);
              return (
                <Key
                  key={l.id}
                  icon={lit ? Lightbulb : LightbulbOff}
                  label={l.name}
                  sub={!ls ? undefined : !ls.reachable ? tr('reason.light_unreachable') : lit && l.caps.brightness ? `${ls.brightness}%` : undefined}
                  on={lit}
                  disabled={ls ? !ls.reachable : false}
                  size={size}
                  onPress={() => void app.setLight({ kind: 'light', id: l.id }, { on: !lit })}
                />
              );
            })}
          </Section>
        )}

        {page.length === 0 && !pc && lights.length === 0 && groups.length === 0 && <Text style={s.hint}>{tr('deck.empty')}</Text>}
      </ScrollView>
    </View>
  );
}

const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, minHeight: 44 },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22, backgroundColor: c.fill },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP },
  key: {
    borderRadius: radius.pad,
    backgroundColor: c.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.line,
    padding: 12,
    justifyContent: 'space-between',
  },
  keyOn: { borderColor: 'rgba(245,158,11,0.6)', backgroundColor: 'rgba(245,158,11,0.10)' },
  keyLabel: { color: c.text, fontSize: 15, fontWeight: '600' },
});
