/** 메인 창의 다섯 화면과 트레이 플라이아웃 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AppWindow, ExternalLink, Globe, Headphones, Plus, QrCode, RefreshCw, Smartphone, Speaker, Trash2, Tv, Undo2, Volume2, VolumeX, type LucideIcon } from 'lucide-react';
import { encode } from 'uqr';
import { actionLabel, DEMO, effectiveTier, groupSummary, HueError, isRetryable, NO_ENTITLEMENT, timeLabel, type AppState, type DemoWorld, type MessageKey } from '@orvenic/core';
import type { AllowedApp, AudioOutput, Bridge, Light, Locale, Preset, Run, Tier } from '@orvenic/protocol';
import pkg from '../package.json';
import { applyGlass, Btn, Card, Icon, ItemStatusLabel, PresetIcon, ReasonLine, Slider, Status, Switch, useUi } from './ui';

export const favoritesOf = (state: AppState, computerId: string): Preset[] =>
  state.data.presets.filter((p) => p.favoriteOn.includes(computerId)).sort((a, b) => a.page - b.page || a.order - b.order);

function PageHead({ title, aside }: { title: string; aside?: ReactNode }) {
  return (
    <div className="page-head">
      <h1>{title}</h1>
      {aside}
    </div>
  );
}

export function PhoneStatus() {
  const { phones, tr } = useUi();
  const online = phones.find((p) => p.online);
  if (online) return <Status tone="ok">{tr('desktop.phoneConnected', { name: online.name })}</Status>;
  const known = phones[0];
  return <Status tone="muted">{known ? tr('desktop.phoneOffline', { name: known.name }) : tr('desktop.noPhone')}</Status>;
}

// ── 대시보드 ────────────────────────────────────────────────────────────

function PresetCard({ preset, compact }: { preset: Preset; compact?: boolean }) {
  const { app, state, tr } = useUi();
  const running = state.runningPresetIds.includes(preset.id);
  const last = state.data.runs.find((r) => r.presetId === preset.id);
  const status = running ? <Status tone="info">{tr('status.running')}</Status> : last ? <ItemStatusLabel status={last.status} /> : null;
  return (
    <button type="button" className={`preset-pad ${compact ? 'compact' : ''}`} aria-busy={running} onClick={() => void app.runPreset(preset.id)}>
      <span className="pad-icon">
        <PresetIcon name={preset.icon} size={compact ? 15 : 18} />
      </span>
      <span className="pad-name">{preset.name}</span>
      {/* 큰 키는 상태 줄 자리를 비워 두어 키 높이가 바뀌지 않게 한다. 작은 키는 상태가 있을 때만 줄을 만든다. */}
      {(status || !compact) && <span className="pad-status">{status}</span>}
    </button>
  );
}

const HEX = /\s*·?\s*(#[0-9A-F]{6})/i;

function RunItemTitle({ actionType, detail }: { actionType: string; detail: string }) {
  const { locale, tr } = useUi();
  const color = HEX.exec(detail)?.[1];
  const rest = color ? detail.replace(HEX, '').trim() : detail;
  return (
    <>
      {color && <span className="swatch" style={{ background: color }} aria-hidden />}
      {actionLabel(locale, actionType, rest || tr('lights.color'))}
    </>
  );
}

export function RunCard({ run, compact }: { run: Run; compact?: boolean }) {
  const { app, tr, locale, localId } = useUi();
  const busy = run.status === 'running';
  // 플라이아웃은 좁다. 잘 끝난 동작은 접고 확인이 필요한 것만 보여 준다.
  const items = compact ? run.items.filter((i) => i.status !== 'done') : run.items;
  return (
    <Card
      title={
        <>
          {run.presetName} <span className="meta-tag">{timeLabel(locale, run.startedAt)}</span>
        </>
      }
      aside={<ItemStatusLabel status={run.status} />}
    >
      {items.map((item) => (
        <div className="exec-step-row" key={item.key}>
          <span>
            <RunItemTitle actionType={item.actionType} detail={item.detail} />
            {!(item.targetKind === 'computer' && item.targetId === localId) && <span className="meta-tag"> {item.targetName}</span>}
            <ReasonLine reason={item.reason} />
            {item.notes.map((note) => (
              <ReasonLine key={note} reason={note} />
            ))}
          </span>
          <ItemStatusLabel status={item.status} />
        </div>
      ))}
      <div className="exec-actions-row">
        {!busy && run.items.some(isRetryable) && (
          <Btn primary onClick={() => void app.retryFailed(run.id)}>
            <Icon of={RefreshCw} size={13} /> {tr('home.retryFailed')}
          </Btn>
        )}
        {!busy && run.undoneAt === undefined && run.items.some((i) => i.undo) && (
          <Btn onClick={() => void app.requestUndo(run.id)}>
            <Icon of={Undo2} size={13} /> {tr('home.undo')}
          </Btn>
        )}
        {run.undoneAt !== undefined && <span className="meta-tag">{tr('home.undone')}</span>}
      </div>
    </Card>
  );
}

export function Dashboard() {
  const { state, tr, localId } = useUi();
  const favorites = favoritesOf(state, localId);
  const run = state.data.runs.find((r) => r.id === state.lastRunId) ?? state.data.runs[0];
  return (
    <>
      <PageHead title={tr('desktop.favorites')} aside={<PhoneStatus />} />
      {favorites.length === 0 ? (
        <p className="empty">{tr('desktop.noFavorites')}</p>
      ) : (
        <div className="preset-grid">
          {favorites.map((p) => (
            <PresetCard key={p.id} preset={p} />
          ))}
        </div>
      )}
      {run && <RunCard run={run} />}
    </>
  );
}

// ── 이 컴퓨터: 소리와 등록 앱 ────────────────────────────────────────────

const OUTPUT_ICON: Record<AudioOutput['kind'], LucideIcon> = { speaker: Speaker, headset: Headphones, hdmi: Tv, other: Volume2 };

const APP_ERRORS = ['invalid_name', 'invalid_url', 'not_found', 'not_an_app'] as const;
function appErrorKey(err: unknown): MessageKey {
  const code = typeof err === 'object' && err !== null && 'code' in err ? err.code : null;
  const known = APP_ERRORS.find((c) => c === code);
  return known ? `desktop.appError.${known}` : 'notice.control_failed';
}

function Apps({ apps }: { apps: AllowedApp[] }) {
  const { app, backend, tr, localId, locale } = useUi();
  const native = backend.native;
  const [error, setError] = useState<MessageKey | null>(null);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');

  const add = async (kind: 'app' | 'url', appName: string, target: string): Promise<boolean> => {
    if (!native) return false;
    try {
      await native.addApp(kind, appName, target);
    } catch (err) {
      setError(appErrorKey(err));
      return false;
    }
    setError(null);
    await app.refreshComputer(localId);
    return true;
  };
  const pick = async () => {
    const path = await native?.pickApp();
    if (path) await add('app', (path.split(/[\\/]/).pop() ?? path).replace(/\.(app|exe|lnk)$/i, ''), path);
  };
  const addUrl = async () => {
    if (await add('url', name.trim(), url.trim())) {
      setName('');
      setUrl('');
    }
  };

  return (
    <Card
      title={tr('computers.apps')}
      aside={
        native && (
          <Btn onClick={() => void pick()}>
            <Icon of={Plus} size={13} /> {tr('desktop.addApp')}
          </Btn>
        )
      }
    >
      <p className="hint">{tr('desktop.appsHint')}</p>
      {apps.length === 0 && <p className="empty">{tr('computers.noApps')}</p>}
      {apps.map((a) => (
        <div className="exec-step-row" key={a.id}>
          <span className="row-title">
            <Icon of={a.kind === 'url' ? Globe : AppWindow} /> {a.name}
          </span>
          <span className="row-actions">
            <Btn label={actionLabel(locale, 'app.launch', a.name)} onClick={() => void app.launchApp(localId, a.id)}>
              <Icon of={ExternalLink} size={13} />
            </Btn>
            {native && (
              <Btn label={`${tr('settings.remove')} · ${a.name}`} onClick={() => void native.removeApp(a.id).then(() => app.refreshComputer(localId))}>
                <Icon of={Trash2} size={13} />
              </Btn>
            )}
          </span>
        </div>
      ))}
      {native && (
        <form className="inline-form" onSubmit={(e) => {
            e.preventDefault();
            void addUrl();
          }}>
          <input aria-label={tr('common.name')} placeholder={tr('common.name')} value={name} maxLength={60} required onChange={(e) => setName(e.target.value)} />
          <input aria-label={tr('desktop.addUrl')} type="url" placeholder={tr('desktop.urlPlaceholder')} value={url} required onChange={(e) => setUrl(e.target.value)} />
          <Btn type="submit">{tr('desktop.addUrl')}</Btn>
        </form>
      )}
      {error && (
        <p className="form-error" role="alert">
          {tr(error)}
        </p>
      )}
    </Card>
  );
}

export function ThisPc() {
  const { app, state, backend, tr, localId, locale } = useUi();
  const live = state.computerStates[localId];
  const pc = live?.state;
  const offline = !live?.online;
  const head = (
    <PageHead
      title={backend.device.name}
      aside={
        offline ? (
          <Status tone="err">{tr('status.disconnected')}</Status>
        ) : (
          backend.native && <Btn onClick={() => void backend.native?.openSoundSettings()}>{tr('computers.openSoundSettings')}</Btn>
        )
      }
    />
  );
  if (!pc) {
    return (
      <>
        {head}
        <p className="empty">{tr('conn.never')}</p>
      </>
    );
  }
  return (
    <>
      {head}
      {offline && (
        <p className="hint">
          {tr('reason.asleep')} · {tr('conn.lastChecked', { time: timeLabel(locale, live?.checkedAt ?? pc.checkedAt) })}
        </p>
      )}
      <Card title={tr('computers.output')}>
        <div className="output-list">
          {pc.outputs.map((o) => (
            <button
              type="button"
              key={o.id}
              className="output-row"
              aria-pressed={o.id === pc.defaultOutputId}
              disabled={offline || !o.connected || !pc.canSwitchOutput}
              onClick={() => void app.setOutput(localId, o.id)}
            >
              <span className="row-title">
                <Icon of={OUTPUT_ICON[o.kind]} /> {o.name}
              </span>
              {o.id === pc.defaultOutputId ? <Status tone="ok">{tr('computers.current')}</Status> : !o.connected ? <span className="meta-tag">{tr('computers.notConnected')}</span> : null}
            </button>
          ))}
        </div>
        {!pc.canSwitchOutput && <p className="hint">{tr('reason.switch_unsupported')}</p>}
        <div className="control-row">
          <span>{tr('computers.volume')}</span>
          <Slider value={pc.volume} label={tr('computers.volume')} disabled={offline} onCommit={(v) => app.setVolume(localId, v)} />
          <span className="mono">{pc.volume}%</span>
        </div>
        <div className="control-row">
          <span>{tr('computers.mute')}</span>
          <Switch on={pc.muted} label={tr('computers.mute')} disabled={offline} onToggle={() => void app.setMuted(localId, !pc.muted)} />
        </div>
        <div className="control-row">
          <span>{tr('computers.mic')}</span>
          {pc.micMuted === null ? (
            <span className="meta-tag">{tr('computers.noMic')}</span>
          ) : (
            <Switch on={pc.micMuted} label={tr('computers.mic')} disabled={offline} onToggle={() => void app.setMicMuted(localId, !pc.micMuted)} />
          )}
        </div>
      </Card>
      <Apps apps={pc.apps} />
    </>
  );
}

// ── 조명 ────────────────────────────────────────────────────────────────

function LightRow({ light }: { light: Light }) {
  const { app, state, tr, phones } = useUi();
  const s = state.lightStates[light.id];
  const lit = Boolean(s?.on && s.reachable);
  const hostId = light.hostPhoneId ?? state.data.settings.bleHostPhoneId;
  const host = phones.find((p) => p.id === hostId) ?? phones[0];
  return (
    <div className="exec-step-row">
      <div className="row-main">
        <div className="row-title">
          {s?.color && <span className="swatch" style={{ background: s.color }} aria-hidden />}
          {light.name} <span className="meta-tag">{tr(light.transport === 'ble' ? 'lights.ble' : 'lights.bridge')}</span>
        </div>
        <div className="row-sub">
          {!s ? (
            <Status tone="muted">{tr('lights.unknown')}</Status>
          ) : !s.reachable ? (
            <Status tone="err">{tr('status.disconnected')}</Status>
          ) : (
            <Status tone={s.on ? 'ok' : 'muted'}>{s.on ? `${tr('lights.on')}${light.caps.brightness ? ` · ${s.brightness}%` : ''}` : tr('lights.off')}</Status>
          )}
          {light.transport === 'ble' && host && <span className="meta-tag">{tr('lights.viaPhone', { name: host.name })}</span>}
        </div>
        {s && lit && light.caps.brightness && (
          <Slider value={s.brightness} label={`${light.name} · ${tr('lights.brightness')}`} onCommit={(v) => app.setLight({ kind: 'light', id: light.id }, { brightness: v })} />
        )}
      </div>
      <Switch on={lit} label={light.name} onToggle={() => void app.setLight({ kind: 'light', id: light.id }, { on: !lit })} />
    </div>
  );
}

function BridgeRow({ bridge }: { bridge: Bridge }) {
  const { app, backend, tr } = useUi();
  const native = backend.native;
  // 데모에는 승인 절차가 없다(가상의 Bridge는 항상 승인된 상태).
  const [linked, setLinked] = useState<boolean | null>(native ? null : true);
  const [error, setError] = useState<MessageKey | null>(null);
  useEffect(() => {
    if (!native) return;
    let current = true;
    void native.bridgeLinked(bridge.id).then((value) => current && setLinked(value));
    return () => {
      current = false;
    };
  }, [native, bridge.id]);

  const link = async () => {
    if (!native) return;
    try {
      await native.linkBridge(bridge, backend.device.name);
    } catch (err) {
      setError(err instanceof HueError && err.code === 'link_button' ? 'lights.pressLink' : 'reason.light_unreachable');
      return;
    }
    setError(null);
    setLinked(true);
    await app.refreshAll();
  };

  return (
    <div className="exec-step-row">
      <div className="row-main">
        <div className="row-title">
          {bridge.name} <span className="meta-tag mono">{bridge.ip}</span>
        </div>
        {linked === false && <div className="reason-line">{tr(error ?? 'lights.pressLink')}</div>}
      </div>
      {linked ? <Status tone="ok">{tr('desktop.bridgeLinked')}</Status> : linked === false ? <Btn onClick={() => void link()}>{tr('desktop.bridgeLink')}</Btn> : null}
    </div>
  );
}

export function Lights() {
  const { app, state, tr } = useUi();
  const { lights, groups, bridges } = state.data;
  return (
    <>
      <PageHead title={tr('tab.lights')} aside={<PhoneStatus />} />
      {lights.length === 0 && <p className="empty">{tr('lights.empty')}</p>}
      {groups.length > 0 && (
        <Card title={tr('lights.groups')}>
          {groups.map((g) => {
            const summary = groupSummary(g, state.lightStates);
            const on = summary === 'all_on' || summary === 'some_on';
            return (
              <div className="exec-step-row" key={g.id}>
                <div className="row-main">
                  <div className="row-title">{g.name}</div>
                  <div className="row-sub">
                    <Status tone={on ? 'ok' : 'muted'}>{tr(`lights.${summary}`)}</Status>
                  </div>
                </div>
                <Switch on={on} label={g.name} onToggle={() => void app.setLight({ kind: 'group', id: g.id }, { on: !on })} />
              </div>
            );
          })}
        </Card>
      )}
      {lights.length > 0 && (
        <Card title={tr('lights.all')}>
          {lights.map((l) => (
            <LightRow key={l.id} light={l} />
          ))}
        </Card>
      )}
      {bridges.length > 0 && (
        <Card title={tr('desktop.bridges')}>
          {bridges.map((b) => (
            <BridgeRow key={b.id} bridge={b} />
          ))}
        </Card>
      )}
    </>
  );
}

// ── 연결: QR, 등록된 폰, 집 밖 연결 ──────────────────────────────────────

function Qr({ text, label }: { text: string; label: string }) {
  // 화면에 띄우는 QR이라 훼손될 일이 없다 → 오류 정정은 가장 낮게 해서 칸을 크게 한다.
  const { size, data } = encode(text, { ecc: 'L', border: 2 });
  let path = '';
  data.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) path += `M${x} ${y}h1v1h-1z`;
    }),
  );
  return (
    <svg className="qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}

function Pairing() {
  const { backend, tr, phones } = useUi();
  const [pairing, setPairing] = useState<{ qr: string; exp: number } | null>(null);
  const [left, setLeft] = useState(0);
  const [failed, setFailed] = useState(false);
  const phoneCount = useRef(phones.length);

  const start = async () => {
    try {
      const next = await backend.pairingStart();
      setLeft(Math.ceil((next.exp - Date.now()) / 1000));
      setPairing(next);
      setFailed(false);
    } catch {
      // 네트워크가 없거나 포트를 열지 못한 경우. 이유는 문구로 안내한다.
      setFailed(true);
    }
  };

  useEffect(() => {
    if (!pairing) return;
    const timer = setInterval(() => {
      const seconds = Math.ceil((pairing.exp - Date.now()) / 1000);
      if (seconds <= 0) setPairing(null);
      else setLeft(seconds);
    }, 500);
    return () => {
      clearInterval(timer);
      // 만료됐거나 화면을 떠나면 QR을 무효로 만든다.
      void backend.pairingStop();
    };
  }, [pairing, backend]);

  // 새 폰이 등록되면 QR은 이미 쓰인 것이다.
  useEffect(() => {
    if (phones.length > phoneCount.current) setPairing(null);
    phoneCount.current = phones.length;
  }, [phones.length]);

  return (
    <Card title={tr('pairing.title')}>
      <div className="qr-wrap">
        {pairing ? (
          <Qr text={pairing.qr} label={tr('desktop.showQr')} />
        ) : (
          <div className="qr qr-idle" aria-hidden>
            <Icon of={QrCode} size={40} />
          </div>
        )}
        <div className="row-main">
          <p className="hint">{tr('desktop.qrHint')}</p>
          {pairing ? (
            <Status tone="info">{tr('desktop.qrExpires', { s: left })}</Status>
          ) : (
            <Btn primary onClick={() => void start()}>
              <Icon of={QrCode} size={13} /> {tr('desktop.showQr')}
            </Btn>
          )}
          {failed && (
            <p className="form-error" role="alert">
              {tr('desktop.noNetwork')}
            </p>
          )}
        </div>
      </div>
    </Card>
  );
}

export function Connect() {
  const { backend, tr, phones, reloadPhones, relayConnected } = useUi();
  const native = backend.native;
  return (
    <>
      <PageHead title={tr('tab.connect')} aside={<PhoneStatus />} />
      <Pairing />
      <Card title={tr('desktop.phones')}>
        {phones.length === 0 && <p className="empty">{tr('desktop.noPhones')}</p>}
        {phones.map((p) => (
          <div className="exec-step-row" key={p.id}>
            <span className="row-title">
              <Icon of={Smartphone} /> {p.name}
            </span>
            <span className="row-actions">
              <Status tone={p.online ? 'ok' : 'muted'}>{tr(p.online ? 'conn.connected' : 'conn.disconnected')}</Status>
              {native && <Btn onClick={() => void native.removePhone(p.id).then(reloadPhones)}>{tr('desktop.revoke')}</Btn>}
            </span>
          </div>
        ))}
      </Card>
      <Card title={tr('desktop.remote')}>
        <div className="control-row">
          {relayConnected ? <Status tone="ok">{tr('desktop.remoteOn')}</Status> : <span className="hint">{tr('desktop.remoteOff')}</span>}
          {relayConnected && native && <Btn onClick={() => void native.relayStop()}>{tr('settings.unpair')}</Btn>}
        </div>
      </Card>
      <p className="hint">{tr('desktop.background')}</p>
    </>
  );
}

// ── 설정 ────────────────────────────────────────────────────────────────

function Segment<T extends string>({ label, value, options, onPick }: { label: string; value: T; options: readonly { id: T; text: string }[]; onPick: (id: T) => void }) {
  return (
    <span className="segment" role="group" aria-label={label}>
      {options.map((o) => (
        <button type="button" key={o.id} aria-pressed={o.id === value} onClick={() => onPick(o.id)}>
          {o.text}
        </button>
      ))}
    </span>
  );
}

type UpdateState = { step: 'idle' | 'checking' | 'latest' | 'failed' | 'installing' } | { step: 'found'; version: string; install: () => Promise<void> };

function NativeSettings() {
  const { backend, tr } = useUi();
  const native = backend.native;
  const [autostart, setAutostart] = useState<boolean | null>(null);
  const [update, setUpdate] = useState<UpdateState>({ step: 'idle' });
  const [glass, setGlass] = useState(() => document.documentElement.dataset.glass !== 'off');
  useEffect(() => {
    void native?.autostart.get().then(setAutostart);
  }, [native]);
  if (!native) return null;

  const toggleAutostart = async () => {
    await native.autostart.set(!autostart);
    setAutostart(await native.autostart.get());
  };
  const check = async () => {
    setUpdate({ step: 'checking' });
    try {
      const found = await native.checkUpdate();
      setUpdate(found ? { step: 'found', ...found } : { step: 'latest' });
    } catch {
      setUpdate({ step: 'failed' });
    }
  };
  const install = async (run: () => Promise<void>) => {
    setUpdate({ step: 'installing' });
    try {
      await run();
    } catch {
      setUpdate({ step: 'failed' });
    }
  };

  return (
    <>
      <div className="control-row">
        <span>{tr('desktop.autostart')}</span>
        <Switch on={autostart === true} label={tr('desktop.autostart')} disabled={autostart === null} onToggle={() => void toggleAutostart()} />
      </div>
      <div className="control-row">
        <span>{tr('desktop.glass')}</span>
        <Switch on={glass} label={tr('desktop.glass')} onToggle={() => setGlass(applyGlass(!glass))} />
      </div>
      <div className="control-row">
        <span>
          {tr('settings.version')} <span className="mono">{pkg.version}</span>
        </span>
        <span className="row-actions">
          {update.step === 'latest' && <Status tone="ok">{tr('desktop.upToDate')}</Status>}
          {update.step === 'failed' && <Status tone="err">{tr('desktop.updateFailed')}</Status>}
          {update.step === 'found' ? (
            <Btn primary onClick={() => void install(update.install)}>
              {tr('desktop.updateAvailable', { version: update.version })}
            </Btn>
          ) : (
            <Btn disabled={update.step === 'checking' || update.step === 'installing'} onClick={() => void check()}>
              {tr('desktop.checkUpdate')}
            </Btn>
          )}
        </span>
      </div>
    </>
  );
}

function DemoPanel({ world }: { world: DemoWorld }) {
  const { app, state, backend, tr, localId } = useUi();
  // 가상의 집은 스토어 밖에 있다. 스위치를 누른 즉시 다시 그리려고 둔 값.
  const [, redraw] = useState(0);
  const act = (change: () => void) => () => {
    change();
    redraw((n) => n + 1);
  };
  const sit = world.situation();
  const light = state.data.lights[0];
  const tier = effectiveTier(state.entitlement, Date.now());
  const setTier = (next: Tier) =>
    app.setEntitlement({
      ...NO_ENTITLEMENT,
      lifetime: next === 'pro',
      subscription: next === 'cloud' ? { expiresAt: Date.now() + 30 * 86_400_000 } : null,
      verifiedAt: Date.now(),
    });
  return (
    <Card title={tr('demo.title')} aside={<span className="meta-tag">{tr('demo.label')}</span>}>
      <div className="control-row">
        <span>{tr('demo.sleep', { name: backend.device.name })}</span>
        <Switch on={Boolean(sit.asleep[localId])} label={tr('demo.sleep', { name: backend.device.name })} onToggle={act(() => world.setAsleep(localId, !sit.asleep[localId]))} />
      </div>
      {localId === DEMO.win && (
        <div className="control-row">
          <span>{tr('demo.unplugHeadset')}</span>
          <Switch on={!sit.headsetConnected} label={tr('demo.unplugHeadset')} onToggle={act(() => world.setOutputConnected(DEMO.win, 'win-hs', !sit.headsetConnected))} />
        </div>
      )}
      <div className="control-row">
        <span>{tr('demo.phoneBle')}</span>
        <Switch on={!sit.phoneBleReady} label={tr('demo.phoneBle')} onToggle={act(() => world.setPhoneBleReady(!sit.phoneBleReady))} />
      </div>
      {light && (
        <div className="control-row">
          <span>{tr('demo.lightOff', { name: light.name })}</span>
          <Switch on={sit.lightPowered[light.id] === false} label={tr('demo.lightOff', { name: light.name })} onToggle={act(() => world.setLightPowered(light.id, sit.lightPowered[light.id] === false))} />
        </div>
      )}
      <div className="control-row">
        <span>{tr('demo.externalVolume')}</span>
        <Btn onClick={act(() => world.externalVolume(localId, 60))}>{tr('common.ok')}</Btn>
      </div>
      <div className="control-row">
        <span>{tr('demo.tier')}</span>
        <Segment
          label={tr('demo.tier')}
          value={tier}
          options={[
            { id: 'free', text: tr('paywall.free') },
            { id: 'pro', text: tr('paywall.pro') },
            { id: 'cloud', text: tr('paywall.cloud') },
          ]}
          onPick={setTier}
        />
      </div>
    </Card>
  );
}

const LANGUAGES: readonly { id: Locale; text: string }[] = [
  { id: 'ko', text: '한국어' },
  { id: 'en', text: 'English' },
];

export function SettingsView() {
  const { app, state, backend, tr, locale } = useUi();
  const tier = effectiveTier(state.entitlement, Date.now());
  return (
    <>
      <PageHead title={tr('tab.settings')} />
      <Card>
        <div className="control-row">
          <span>{tr('desktop.deviceName')}</span>
          <span>
            {backend.device.name}
          </span>
        </div>
        <div className="control-row">
          <span>{tr('settings.language')}</span>
          <Segment label={tr('settings.language')} value={locale} options={LANGUAGES} onPick={(id) => app.setLocale(id)} />
        </div>
        <div className="control-row">
          <span>{tr('desktop.license')}</span>
          <span>
            {tr(`paywall.${tier}`)} <span className="meta-tag">{tr(state.entitlement.verifiedAt > 0 ? 'desktop.licenseFrom' : 'desktop.licenseNone')}</span>
          </span>
        </div>
        <NativeSettings />
      </Card>
      {backend.demo && <DemoPanel world={backend.demo} />}
    </>
  );
}

// ── 트레이 플라이아웃 / 메뉴 막대 팝오버 ──────────────────────────────────

export function Flyout() {
  const { app, state, backend, tr, localId } = useUi();
  const live = state.computerStates[localId];
  const pc = live?.state;
  const offline = !live?.online;
  const output = pc?.outputs.find((o) => o.id === pc.defaultOutputId);
  const favorites = favoritesOf(state, localId).slice(0, 6);
  const run = state.data.runs.find((r) => r.id === state.lastRunId);
  const { groups } = state.data;
  return (
    <>
      <div className="card-head">
        <strong className="row-title">{backend.device.name}</strong>
        <PhoneStatus />
      </div>

      {pc && (
        <div className="flyout-block">
          <div className="flyout-label">{tr('desktop.currentOutput')}</div>
          <div className="control-row">
            <span className="row-title">
              <Icon of={output ? OUTPUT_ICON[output.kind] : Volume2} /> {output?.name ?? tr('computers.notConnected')}
            </span>
            <span className="mono">{pc.muted ? tr('computers.mute') : `${pc.volume}%`}</span>
          </div>
          <div className="control-row">
            <Btn label={tr('computers.mute')} pressed={pc.muted} disabled={offline} onClick={() => void app.setMuted(localId, !pc.muted)}>
              <Icon of={pc.muted ? VolumeX : Volume2} size={15} />
            </Btn>
            <Slider value={pc.volume} label={tr('computers.volume')} disabled={offline || pc.muted} onCommit={(v) => app.setVolume(localId, v)} />
          </div>
        </div>
      )}

      <div className="flyout-label">{tr('desktop.favorites')}</div>
      {favorites.length === 0 ? (
        <p className="empty">{tr('desktop.noFavorites')}</p>
      ) : (
        <div className="preset-grid compact">
          {favorites.map((p) => (
            <PresetCard key={p.id} preset={p} compact />
          ))}
        </div>
      )}
      {run && run.status !== 'done' && <RunCard run={run} compact />}

      {groups.length > 0 && (
        <>
          <div className="flyout-label">{tr('lights.groups')}</div>
          {groups.slice(0, 3).map((g) => {
            const summary = groupSummary(g, state.lightStates);
            const on = summary === 'all_on' || summary === 'some_on';
            return (
              <div className="flyout-block control-row" key={g.id}>
                <span>
                  {g.name} <span className="meta-tag">{tr(`lights.${summary}`)}</span>
                </span>
                <Switch on={on} label={g.name} onToggle={() => void app.setLight({ kind: 'group', id: g.id }, { on: !on })} />
              </div>
            );
          })}
        </>
      )}

      {backend.native && backend.view === 'flyout' && (
        <div className="exec-actions-row">
          <Btn onClick={() => void backend.native?.openMain()}>{tr('desktop.openMain')}</Btn>
        </div>
      )}
    </>
  );
}
