/** 아래에서 올라오는 시트들. 스토어의 state.sheet 하나가 어떤 시트를 띄울지 정한다. */
import { useEffect, useState, type ReactNode } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { DEMO, effectiveTier, NO_ENTITLEMENT, timeLabel } from '@orvenic/core';
import { fromBase64, HandshakeError, keyFromPassphrase, openBlob, QrError, randomBytes, sealBlob, toBase64, type Light, type Tier } from '@orvenic/protocol';
import { Btn, c, Card, ItemStatusLabel, radius, Row, styles as s, Switch, useUi } from './ui';
import type { Product } from './types';
import { showRewarded } from './ads';

function Sheet({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const { tr } = useUi();
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={st.scrim} onPress={onClose} accessibilityLabel={tr('common.close')} />
      <View style={st.sheet} accessibilityViewIsModal>
        <View style={st.grab} />
        <View style={st.sheetHead}>
          <Text style={[s.h1, { fontSize: 20 }]} accessibilityRole="header">
            {title}
          </Text>
          <Btn onPress={onClose}>{tr('common.close')}</Btn>
        </View>
        <ScrollView contentContainerStyle={{ paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      </View>
    </Modal>
  );
}

// ── 컴퓨터 연결(QR) ─────────────────────────────────────────────────────

function Pairing() {
  const { app, backend, tr, state } = useUi();
  const [permission, requestPermission] = useCameraPermissions();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'pairing.invalid' | 'pairing.expired' | 'pairing.failed' | 'pairing.rejected' | null>(null);
  const [pasted, setPasted] = useState('');
  const close = () => app.closeSheet();

  const pair = async (text: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const computer = await backend.pair(text.trim());
      const result = app.addComputer(computer);
      if (!result.ok) app.openSheet({ kind: 'paywall', reason: result.reason });
      else close();
    } catch (err) {
      setError(err instanceof QrError ? (err.code === 'expired' ? 'pairing.expired' : 'pairing.invalid') : err instanceof HandshakeError ? 'pairing.rejected' : 'pairing.failed');
    } finally {
      setBusy(false);
    }
  };
  const demoPair = () => {
    // 데모: 시드에 있던 PC를 다시 연결한다(지웠다면 되살린다).
    const seed = backend.seed?.();
    const missing = seed?.computers.find((pc) => !state.data.computers.some((x) => x.id === pc.id));
    if (missing) {
      const result = app.addComputer(missing);
      if (!result.ok) return app.openSheet({ kind: 'paywall', reason: result.reason });
    }
    close();
  };

  return (
    <Sheet title={tr('pairing.title')} onClose={close}>
      <Text style={s.hint}>{tr('pairing.hint')}</Text>
      {Platform.OS !== 'web' && backend.kind === 'device' && (
        <View style={st.camera}>
          {permission?.granted ? (
            <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={busy ? undefined : (r) => void pair(r.data)} />
          ) : (
            <View style={st.cameraOff}>
              {permission && !permission.canAskAgain ? <Text style={s.sub}>{tr('pairing.cameraDenied')}</Text> : <Btn onPress={() => void requestPermission()}>{tr('pairing.title')}</Btn>}
            </View>
          )}
        </View>
      )}
      {busy && <Text style={s.sub}>{tr('pairing.connecting')}</Text>}
      {error && <Text style={s.error}>{tr(error)}</Text>}
      <Text style={[s.meta, { marginTop: 12 }]}>{tr('pairing.paste')}</Text>
      <TextInput value={pasted} onChangeText={setPasted} placeholder="orvenic://pair?d=…" placeholderTextColor={c.text3} autoCapitalize="none" autoCorrect={false} style={st.input} />
      <Btn primary disabled={!pasted.trim() || busy} onPress={() => void pair(pasted)} style={{ marginTop: 8 }}>
        {tr('common.add')}
      </Btn>
      {backend.demo && (
        <Btn onPress={demoPair} style={{ marginTop: 8 }}>
          {tr('pairing.demo')}
        </Btn>
      )}
    </Sheet>
  );
}

// ── 요금제 ──────────────────────────────────────────────────────────────

function Paywall({ reason }: { reason: 'preset_limit' | 'page_limit' | 'computer_limit' | null }) {
  const { app, backend, state, tr } = useUi();
  const [prices, setPrices] = useState<Record<Product, string> | null | undefined>(undefined);
  const [message, setMessage] = useState<'paywall.storeUnavailable' | 'paywall.restored' | 'paywall.nothingToRestore' | 'paywall.needsLogin' | null>(null);
  const [busy, setBusy] = useState(false);
  const tier = effectiveTier(state.entitlement, Date.now());
  useEffect(() => {
    void backend.billing.prices().then(setPrices, () => setPrices(null));
  }, [backend]);

  const buy = async (product: Product) => {
    if (product !== 'pro' && !(await backend.account.current())) return setMessage('paywall.needsLogin');
    setBusy(true);
    try {
      app.setEntitlement(await backend.billing.purchase(product));
      app.closeSheet();
    } catch {
      // 사용자가 취소했거나 스토어 오류. 결제는 일어나지 않았다.
      setMessage('paywall.storeUnavailable');
    } finally {
      setBusy(false);
    }
  };
  const restore = async () => {
    setBusy(true);
    try {
      const restored = await backend.billing.restore();
      app.setEntitlement(restored);
      setMessage(effectiveTier(restored, Date.now()) === 'free' ? 'paywall.nothingToRestore' : 'paywall.restored');
    } catch {
      setMessage('paywall.storeUnavailable');
    } finally {
      setBusy(false);
    }
  };
  const plan = (id: Tier, children?: ReactNode) => (
    <Card title={tr(`paywall.${id}`)} aside={tier === id ? <Text style={s.meta}>{tr('paywall.current')}</Text> : undefined}>
      <Text style={s.sub}>{tr(`paywall.${id}.desc`)}</Text>
      {children}
    </Card>
  );
  const rewardedActive = state.entitlement.rewardedSlotUntil !== null && state.entitlement.rewardedSlotUntil > Date.now();
  return (
    <Sheet title={tr('paywall.title')} onClose={() => app.closeSheet()}>
      {reason && <Text style={[s.body, { marginBottom: 10 }]}>{tr(`paywall.limit.${reason}`, { limit: 2 })}</Text>}
      {backend.demo && <Text style={s.meta}>{tr('paywall.demoNote')}</Text>}
      {plan(
        'free',
        tier === 'free' &&
          (rewardedActive ? (
            <Text style={[s.meta, { marginTop: 8 }]}>{tr('paywall.rewardedActive')}</Text>
          ) : (
            <Btn disabled={busy} onPress={() => void showRewarded().then((earned) => earned && app.grantRewardedSlot())} style={{ marginTop: 10 }}>
              {tr('paywall.rewarded')}
            </Btn>
          )),
      )}
      {plan(
        'pro',
        tier === 'free' && (
          <Btn primary disabled={!prices || busy} onPress={() => void buy('pro')} style={{ marginTop: 10 }}>
            {`${tr('paywall.buy')} ${prices?.pro ?? ''}`}
          </Btn>
        ),
      )}
      {plan(
        'cloud',
        tier !== 'cloud' && (
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
            <Btn disabled={!prices || busy} onPress={() => void buy('cloud_monthly')} style={{ flex: 1 }}>
              {`${tr('paywall.subscribeMonthly')} ${prices?.cloud_monthly ?? ''}`}
            </Btn>
            <Btn disabled={!prices || busy} onPress={() => void buy('cloud_yearly')} style={{ flex: 1 }}>
              {`${tr('paywall.subscribeYearly')} ${prices?.cloud_yearly ?? ''}`}
            </Btn>
          </View>
        ),
      )}
      {prices === null && <Text style={s.error}>{tr('paywall.storeUnavailable')}</Text>}
      {message && <Text style={message === 'paywall.restored' ? s.sub : s.error}>{tr(message)}</Text>}
      <Text style={[s.meta, { marginVertical: 10 }]}>{tr('paywall.autoRenew')}</Text>
      <Btn disabled={busy} onPress={() => void restore()}>
        {tr('paywall.restore')}
      </Btn>
    </Sheet>
  );
}

// ── 되돌리기 확인 / 조명 중복 확인 ────────────────────────────────────────

const show = (v: unknown): string => (typeof v === 'number' ? `${v}%` : typeof v === 'boolean' ? (v ? 'ON' : 'OFF') : typeof v === 'string' ? v : v && typeof v === 'object' ? Object.values(v).filter((x) => x !== null && x !== undefined).map(show).join(' · ') : '–');

function UndoConfirm() {
  const { app, state, tr } = useUi();
  if (state.sheet?.kind !== 'undo') return null;
  return (
    <Sheet title={tr('undo.title')} onClose={() => app.closeSheet()}>
      <Text style={s.hint}>{tr('undo.body')}</Text>
      {state.sheet.plan.entries
        .filter((e) => e.conflict)
        .map((e) => (
          <Text key={e.key} style={[s.body, { marginVertical: 4 }]}>
            {tr('undo.row', { name: e.targetName, current: show(e.current), before: show(e.before) })}
          </Text>
        ))}
      <Btn primary onPress={() => void app.confirmUndo(true)} style={{ marginTop: 12 }}>
        {tr('undo.overwrite')}
      </Btn>
      <Btn onPress={() => void app.confirmUndo(false)} style={{ marginTop: 8 }}>
        {tr('undo.keep')}
      </Btn>
    </Sheet>
  );
}

function Duplicate() {
  const { app, state, tr } = useUi();
  if (state.sheet?.kind !== 'duplicate') return null;
  const { incoming, candidates } = state.sheet;
  return (
    <Sheet title={tr('lights.add')} onClose={() => app.resolveDuplicate(null)}>
      <Text style={s.hint}>{incoming.name}</Text>
      {candidates.map((l) => (
        <Btn key={l.id} onPress={() => app.resolveDuplicate(l.id)} style={{ marginTop: 8 }}>
          {`${l.name} · ${tr('notice.light_merged')}`}
        </Btn>
      ))}
      <Btn primary onPress={() => app.resolveDuplicate(null)} style={{ marginTop: 8 }}>
        {tr('common.add')}
      </Btn>
    </Sheet>
  );
}

// ── 조명 추가 ───────────────────────────────────────────────────────────

function AddLight() {
  const { app, backend, tr } = useUi();
  const [found, setFound] = useState<Light[] | null>(null);
  const [failed, setFailed] = useState(false);
  const scan = async () => {
    setFound(null);
    setFailed(false);
    try {
      setFound(await backend.scanLights());
    } catch {
      setFailed(true);
      setFound([]);
    }
  };
  useEffect(() => {
    void scan();
    // 시트를 열 때 한 번 찾는다.
  }, []);
  return (
    <Sheet title={tr('lights.add')} onClose={() => app.closeSheet()}>
      <Text style={s.meta}>{tr('lights.searchBle')}</Text>
      {found === null && <Text style={s.sub}>{tr('lights.scanning')}</Text>}
      {failed && <Text style={s.error}>{tr('lights.bluetoothOff')}</Text>}
      {found?.map((l) => (
        <Row key={l.id}>
          <View style={{ flex: 1 }}>
            <Text style={s.body}>{l.name}</Text>
            {!l.model && <Text style={s.meta}>{tr('lights.unverifiedModel')}</Text>}
          </View>
          <Btn
            onPress={() => {
              app.addLight(l);
              setFound((list) => list?.filter((x) => x.id !== l.id) ?? null);
            }}
          >
            {tr('common.add')}
          </Btn>
        </Row>
      ))}
      {found !== null && (
        <Btn onPress={() => void scan()} style={{ marginTop: 10 }}>
          {tr('lights.searchBle')}
        </Btn>
      )}
    </Sheet>
  );
}

// ── 데모 상황 / 기록 / 계정 / 백업 ────────────────────────────────────────

function DemoSituations() {
  const { app, backend, state, tr } = useUi();
  const [, redraw] = useState(0);
  const world = backend.demo;
  if (!world) return null;
  const sit = world.situation();
  const act = (fn: () => void) => () => {
    fn();
    redraw((n) => n + 1);
  };
  const light = state.data.lights[0];
  const tier = effectiveTier(state.entitlement, Date.now());
  return (
    <Sheet title={tr('demo.title')} onClose={() => app.closeSheet()}>
      {state.data.computers.map((pc) => (
        <Row key={pc.id}>
          <Text style={s.body}>{tr('demo.sleep', { name: pc.name })}</Text>
          <Switch on={Boolean(sit.asleep[pc.id])} label={tr('demo.sleep', { name: pc.name })} onToggle={act(() => world.setAsleep(pc.id, !sit.asleep[pc.id]))} />
        </Row>
      ))}
      <Row>
        <Text style={s.body}>{tr('demo.unplugHeadset')}</Text>
        <Switch on={!sit.headsetConnected} label={tr('demo.unplugHeadset')} onToggle={act(() => world.setOutputConnected(DEMO.win, 'win-hs', !sit.headsetConnected))} />
      </Row>
      <Row>
        <Text style={s.body}>{tr('demo.phoneBle')}</Text>
        <Switch on={!sit.phoneBleReady} label={tr('demo.phoneBle')} onToggle={act(() => world.setPhoneBleReady(!sit.phoneBleReady))} />
      </Row>
      {light && (
        <Row>
          <Text style={s.body}>{tr('demo.lightOff', { name: light.name })}</Text>
          <Switch on={sit.lightPowered[light.id] === false} label={tr('demo.lightOff', { name: light.name })} onToggle={act(() => world.setLightPowered(light.id, sit.lightPowered[light.id] === false))} />
        </Row>
      )}
      <Row>
        <Text style={s.body}>{tr('demo.externalVolume')}</Text>
        <Btn onPress={act(() => world.externalVolume(DEMO.win, 60))}>{tr('common.ok')}</Btn>
      </Row>
      <Text style={[s.meta, { marginTop: 12 }]}>{tr('demo.tier')}</Text>
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
        {(['free', 'pro', 'cloud'] as const).map((id) => (
          <Btn
            key={id}
            pressed={tier === id}
            onPress={() =>
              app.setEntitlement({ ...NO_ENTITLEMENT, lifetime: id === 'pro', subscription: id === 'cloud' ? { expiresAt: Date.now() + 30 * 86_400_000 } : null, verifiedAt: Date.now() })
            }
            style={{ flex: 1 }}
          >
            {tr(`paywall.${id}`)}
          </Btn>
        ))}
      </View>
    </Sheet>
  );
}

function History() {
  const { app, state, tr, locale } = useUi();
  return (
    <Sheet title={tr('settings.history')} onClose={() => app.closeSheet()}>
      {state.data.runs.length === 0 && <Text style={s.hint}>{tr('settings.historyEmpty')}</Text>}
      {state.data.runs.map((run) => (
        <Row key={run.id}>
          <View style={{ flex: 1 }}>
            <Text style={s.body}>{run.presetName}</Text>
            <Text style={s.meta}>{timeLabel(locale, run.startedAt)}</Text>
          </View>
          <ItemStatusLabel status={run.status} />
        </Row>
      ))}
    </Sheet>
  );
}

function Account() {
  const { app, backend, state, tr } = useUi();
  const [account, setAccount] = useState<Awaited<ReturnType<typeof backend.account.current>>>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    void backend.account.current().then(setAccount, () => setAccount(null));
  }, [backend]);
  const signIn = async (provider: 'apple' | 'google') => {
    try {
      setAccount(await backend.account.signIn(provider));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  };
  const cloud = effectiveTier(state.entitlement, Date.now()) === 'cloud';
  return (
    <Sheet title={tr('settings.account')} onClose={() => app.closeSheet()}>
      {account ? (
        <>
          <Text style={s.body}>{tr('account.signedIn')}</Text>
          <Text style={s.meta}>{account.provider === 'apple' ? 'Apple' : account.provider === 'google' ? 'Google' : tr('login.emailLabel')}</Text>
          {!cloud && <Text style={s.hint}>{tr('account.syncOff')}</Text>}
          <Btn
            onPress={() => {
              void backend.account.signOut().then(() => setAccount(null));
            }}
            style={{ marginTop: 12 }}
          >
            {tr('account.signOut')}
          </Btn>
        </>
      ) : (
        <>
          <Text style={s.hint}>{tr('account.signedOut')}</Text>
          {Platform.OS !== 'android' && (
            <Btn primary onPress={() => void signIn('apple')} style={{ marginTop: 8 }}>
              {tr('account.signInApple')}
            </Btn>
          )}
          <Btn onPress={() => void signIn('google')} style={{ marginTop: 8 }}>
            {tr('account.signInGoogle')}
          </Btn>
        </>
      )}
      {failed && <Text style={s.error}>{tr('account.failed')}</Text>}
    </Sheet>
  );
}

/** 백업 파일 = "OCB1." + base64(salt 16바이트) + "." + 암호문. 암호에서 키를 만들어(scrypt) 잠근다. */
const BACKUP_PREFIX = 'OCB1.';
function Backup() {
  const { app, tr } = useUi();
  const [passphrase, setPassphrase] = useState('');
  const [text, setText] = useState('');
  const [error, setError] = useState(false);
  const make = () => {
    const salt = randomBytes(16);
    setText(`${BACKUP_PREFIX}${toBase64(salt)}.${sealBlob(keyFromPassphrase(passphrase, salt), JSON.stringify(app.exportData()))}`);
    setError(false);
  };
  const load = () => {
    try {
      const [salt, blob] = text.trim().slice(BACKUP_PREFIX.length).split('.');
      if (!text.trim().startsWith(BACKUP_PREFIX) || !salt || !blob) throw new Error('format');
      app.importData(JSON.parse(openBlob(keyFromPassphrase(passphrase, fromBase64(salt)), blob)) as unknown);
      app.closeSheet();
    } catch {
      // 암호가 틀리면 복호화가 실패한다. 기존 데이터는 건드리지 않는다.
      setError(true);
    }
  };
  return (
    <Sheet title={tr('settings.backup')} onClose={() => app.closeSheet()}>
      <Text style={s.hint}>{tr('backup.hint')}</Text>
      <TextInput value={passphrase} onChangeText={setPassphrase} placeholder={tr('backup.passphrase')} placeholderTextColor={c.text3} secureTextEntry style={st.input} accessibilityLabel={tr('backup.passphrase')} />
      <View style={{ flexDirection: 'row', gap: 8, marginVertical: 8 }}>
        <Btn primary disabled={passphrase.length < 8} onPress={make} style={{ flex: 1 }}>
          {tr('backup.export')}
        </Btn>
        <Btn disabled={passphrase.length < 8 || !text.trim()} onPress={load} style={{ flex: 1 }}>
          {tr('backup.import')}
        </Btn>
      </View>
      <TextInput value={text} onChangeText={setText} placeholder={tr('backup.paste')} placeholderTextColor={c.text3} multiline selectTextOnFocus style={[st.input, { minHeight: 110, textAlignVertical: 'top' }]} />
      {error && <Text style={s.error}>{tr('backup.wrong')}</Text>}
    </Sheet>
  );
}

export function Sheets() {
  const { state } = useUi();
  switch (state.sheet?.kind) {
    case 'pairing':
      return <Pairing />;
    case 'paywall':
      return <Paywall reason={state.sheet.reason} />;
    case 'undo':
      return <UndoConfirm />;
    case 'duplicate':
      return <Duplicate />;
    case 'add_light':
      return <AddLight />;
    case 'demo':
      return <DemoSituations />;
    case 'history':
      return <History />;
    case 'account':
      return <Account />;
    case 'backup':
      return <Backup />;
    case undefined:
      return null;
  }
}


const st = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' },
  sheet: { maxHeight: '88%', backgroundColor: '#1C1F27', borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 18, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, borderColor: c.lineTop },
  grab: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.25)', marginBottom: 10 },
  sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  camera: { height: 260, borderRadius: radius.card, overflow: 'hidden', backgroundColor: '#000', marginVertical: 10 },
  cameraOff: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20 },
  input: { color: c.text, fontSize: 15, minHeight: 44, paddingHorizontal: 12, paddingVertical: 10, borderRadius: radius.ctrl, backgroundColor: 'rgba(0,0,0,0.3)', marginTop: 6, borderWidth: StyleSheet.hairlineWidth, borderColor: c.line },
});

