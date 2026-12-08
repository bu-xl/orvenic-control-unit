//! 폰 연결을 받아 요청을 처리하는 중심. 화면(Tauri)과 분리돼 있어 창 없이도 돌고, 그대로 테스트한다.
//! 폰이 보내는 PC 제어 요청은 전부 여기서 끝나므로 창이 닫혀 트레이에만 있어도 동작한다.

use std::collections::{HashMap, VecDeque};
use std::net::IpAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU16, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use futures_util::{SinkExt, StreamExt};
use ocu_link::{encode_qr, random32, verify_proof, Call, Conn, Ctx, Event, Identity, Phone, Proof, QrPayload, RpcError};
use ocu_system::{AudioError, AudioState};
use serde_json::{json, Value};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, oneshot, Semaphore};
use tokio::task::JoinHandle;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::tungstenite::Message;

use crate::hue::Hue;
use crate::store::Store;

pub const DEFAULT_PORT: u16 = 47821;
const PAIRING_WINDOW: Duration = Duration::from_secs(60);
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);
const PING_EVERY: Duration = Duration::from_secs(20);
const CLOSE_GRACE: Duration = Duration::from_secs(1);
/// 이 시간 동안 아무것도(pong 포함) 오지 않으면 끊긴 것으로 본다.
const IDLE_TIMEOUT: Duration = Duration::from_secs(60);
const PHONE_REPLY_TIMEOUT: Duration = Duration::from_secs(8);
const MAX_FRAME: usize = 512 * 1024;
const MAX_CONNECTIONS: usize = 32;
const REMEMBERED_OPS: usize = 512;

/// OS 키체인. 테스트에서는 메모리 구현으로 바꿔 끼운다.
pub trait Secrets: Send + Sync {
    fn get(&self, name: &str) -> Result<Option<String>, String>;
    fn set(&self, name: &str, value: &str) -> Result<(), String>;
    fn delete(&self, name: &str) -> Result<(), String>;
}

pub type Emit = Box<dyn Fn(&str, Value) + Send + Sync>;

pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn internal(msg: impl ToString) -> RpcError {
    RpcError::new("internal", msg.to_string())
}

fn audio_error(err: AudioError) -> RpcError {
    match err {
        AudioError::Unavailable => RpcError::new("output_unavailable", "device is not connected"),
        AudioError::Unsupported => RpcError::new("unsupported", "this device does not support it"),
        AudioError::Os(msg) => internal(msg),
    }
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Result<T, RpcError> {
    tokio::task::spawn_blocking(work).await.map_err(internal)
}

/// 이 컴퓨터의 사설망 IPv4 주소
pub fn local_ips() -> Vec<String> {
    let mut ips: Vec<String> = local_ip_address::list_afinet_netifas()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|(_, ip)| match ip {
            IpAddr::V4(v4) if v4.is_private() => Some(v4.to_string()),
            _ => None,
        })
        .collect();
    ips.sort();
    ips.dedup();
    ips
}

enum Out {
    Text(String),
    Close,
}

struct Link {
    id: u64,
    /// 같은 네트워크의 직접 연결인가. QR 페어링은 직접 연결에서만 받는다.
    local: bool,
    conn: Mutex<Conn>,
    out: Box<dyn Fn(Out) + Send + Sync>,
}

/// 같은 요청이 다시 오면(재전송) 다시 실행하지 않고 처음 결과를 돌려주기 위한 기록
#[derive(Default)]
struct Recent {
    order: VecDeque<String>,
    results: HashMap<String, Result<Value, RpcError>>,
}

impl Recent {
    fn put(&mut self, key: String, result: Result<Value, RpcError>) {
        if self.results.insert(key.clone(), result).is_none() {
            self.order.push_back(key);
            if self.order.len() > REMEMBERED_OPS {
                if let Some(oldest) = self.order.pop_front() {
                    self.results.remove(&oldest);
                }
            }
        }
    }
}

pub struct Hub {
    pub device_id: String,
    pub device_name: String,
    pub identity: Identity,
    pub store: Store,
    pub secrets: Box<dyn Secrets>,
    pub hue: Hue,
    /// 웹 앱마다 쓰는 전용 폴더(브라우저 프로필·맥 앱 껍데기)의 부모. `<여기>/<앱 id>`
    pub web_root: PathBuf,
    emit: Emit,
    port: AtomicU16,
    counter: AtomicU64,
    pairing: Mutex<Option<([u8; 32], Instant)>>,
    /// 폰 id → 지금 살아 있는 연결
    links: Mutex<HashMap<String, Arc<Link>>>,
    /// 폰에 보낸 요청 id → 응답을 기다리는 쪽
    waiting: Mutex<HashMap<String, oneshot::Sender<Result<Value, RpcError>>>>,
    recent: Mutex<Recent>,
    last_state: Mutex<Option<Value>>,
    relay: Mutex<Option<JoinHandle<()>>>,
    /// 릴레이에 붙어 있는가. 화면이 처음 열릴 때 `info()`로 읽는다.
    relay_up: AtomicBool,
}

impl Hub {
    pub fn new(device_id: String, device_name: String, identity: Identity, store: Store, secrets: Box<dyn Secrets>, web_root: PathBuf, emit: Emit) -> Result<Arc<Self>, String> {
        Ok(Arc::new(Self {
            device_id,
            device_name,
            identity,
            store,
            secrets,
            hue: Hue::new()?,
            web_root,
            emit,
            port: AtomicU16::new(0),
            counter: AtomicU64::new(1),
            pairing: Mutex::new(None),
            links: Mutex::new(HashMap::new()),
            waiting: Mutex::new(HashMap::new()),
            recent: Mutex::new(Recent::default()),
            last_state: Mutex::new(None),
            relay: Mutex::new(None),
            relay_up: AtomicBool::new(false),
        }))
    }

    pub fn port(&self) -> u16 {
        self.port.load(Ordering::Relaxed)
    }

    pub fn platform() -> &'static str {
        if cfg!(windows) {
            "windows"
        } else {
            "macos"
        }
    }

    pub fn info(&self) -> Value {
        json!({ "id": self.device_id, "name": self.device_name, "platform": Self::platform(), "pubkey": self.identity.public_hex(), "port": self.port(), "ips": local_ips(), "relay": self.relay_up.load(Ordering::Relaxed) })
    }

    // ── 페어링 ───────────────────────────────────────────────────────────

    /// 60초 동안만 유효하고 한 번만 쓸 수 있는 QR을 만든다. 새로 만들면 이전 QR은 무효가 된다.
    pub fn pairing_start(&self) -> Result<Value, &'static str> {
        let ips = local_ips();
        if ips.is_empty() || self.port() == 0 {
            return Err("no_network");
        }
        let nonce = random32();
        *lock(&self.pairing) = Some((nonce, Instant::now() + PAIRING_WINDOW));
        let exp = now_ms() + PAIRING_WINDOW.as_millis() as i64;
        let qr = encode_qr(&QrPayload {
            v: 1,
            id: self.device_id.clone(),
            name: self.device_name.clone(),
            platform: Self::platform(),
            ips,
            port: self.port(),
            nonce: hex::encode(nonce),
            public: self.identity.public_hex(),
            exp,
        });
        Ok(json!({ "qr": qr, "exp": exp }))
    }

    pub fn pairing_stop(&self) {
        *lock(&self.pairing) = None;
    }

    fn live_nonce(&self) -> Option<[u8; 32]> {
        let mut pairing = lock(&self.pairing);
        if pairing.is_some_and(|(_, until)| Instant::now() >= until) {
            *pairing = None;
        }
        pairing.map(|(nonce, _)| nonce)
    }

    pub fn phones(&self) -> Result<Value, String> {
        let online = lock(&self.links);
        Ok(self.store.phones()?.into_iter().map(|p| json!({ "id": p.id, "name": p.name, "pairedAt": p.paired_at, "online": online.contains_key(&p.id) })).collect())
    }

    /// 폰 연결을 해제한다. 살아 있는 연결도 바로 끊는다.
    pub fn forget_phone(&self, id: &str) -> Result<(), String> {
        self.store.phone_remove(id)?;
        if let Some(link) = lock(&self.links).remove(id) {
            (link.out)(Out::Close);
        }
        (self.emit)("phones", Value::Null);
        Ok(())
    }

    // ── 연결 ────────────────────────────────────────────────────────────

    fn link(&self, local: bool, out: Box<dyn Fn(Out) + Send + Sync>) -> Arc<Link> {
        Arc::new(Link { id: self.counter.fetch_add(1, Ordering::Relaxed), local, conn: Mutex::new(Conn::new()), out })
    }

    fn unlink(&self, link: &Link) {
        let removed = {
            let mut links = lock(&self.links);
            let before = links.len();
            links.retain(|_, live| live.id != link.id);
            links.len() != before
        };
        if removed {
            (self.emit)("phones", Value::Null);
        }
    }

    /// 받은 텍스트 하나를 처리한다. false를 돌려주면 연결을 닫는다.
    async fn on_text(self: &Arc<Self>, link: &Arc<Link>, text: &str) -> bool {
        let events = {
            let lookup = |id: &str| self.store.phone_pubkey(id);
            let pairing_nonce = if link.local { self.live_nonce() } else { None };
            let ctx = Ctx { identity: &self.identity, device_id: &self.device_id, lookup_phone: &lookup, pairing_nonce };
            lock(&link.conn).on_text(text, &ctx)
        };
        for event in events {
            match event {
                Event::Send(text) => (link.out)(Out::Text(text)),
                Event::Paired(phone) => {
                    // 저장하지 못한 폰을 연결된 것처럼 두지 않는다.
                    if self.store.phone_put(&phone, now_ms()).is_err() {
                        return false;
                    }
                    self.pairing_stop();
                }
                Event::Authenticated(phone) => {
                    if let Some(old) = lock(&self.links).insert(phone.id, link.clone()) {
                        if old.id != link.id {
                            (old.out)(Out::Close);
                        }
                    }
                    (self.emit)("phones", Value::Null);
                }
                Event::Request { id, call, op } => {
                    let Some(phone) = lock(&link.conn).phone().cloned() else {
                        return false;
                    };
                    let unpair = call == Call::Unpair;
                    let result = self.handle(&phone, call, op).await;
                    if let Some(reply) = lock(&link.conn).respond(&id, result) {
                        (link.out)(Out::Text(reply));
                    }
                    if unpair {
                        return false;
                    }
                }
                Event::Response { id, result } => {
                    if let Some(waiter) = lock(&self.waiting).remove(&id) {
                        let _ = waiter.send(result);
                    }
                }
                Event::Close => return false,
            }
        }
        true
    }

    async fn handle(self: &Arc<Self>, phone: &Phone, call: Call, op: Option<String>) -> Result<Value, RpcError> {
        let key = op.map(|op| format!("{}|{op}", phone.id));
        if let Some(done) = key.as_ref().and_then(|key| lock(&self.recent).results.get(key).cloned()) {
            return done;
        }
        let result = match call {
            Call::FavoritesPut(bundle) => {
                // 화면이 떠 있지 않아도 잃지 않도록 먼저 저장하고, 떠 있으면 바로 알린다.
                self.store.kv_set("favorites.pending", &bundle.to_string()).map_err(internal)?;
                (self.emit)("favorites", bundle);
                Ok(json!({}))
            }
            Call::EntitlementPut(proof) => self.entitlement_put(phone, proof),
            Call::CloudGrant { relay_url, token } => {
                self.secrets.set("relay", &json!({ "url": relay_url, "token": token }).to_string()).map_err(internal)?;
                self.start_relay();
                Ok(json!({}))
            }
            Call::HueProxy { bridge_id, method, path, body } => self.hue_proxy(&bridge_id, &method, &path, body.as_ref()).await,
            Call::Unpair => self.store.phone_remove(&phone.id).map(|()| json!({})).map_err(internal),
            pc => self.execute(pc).await,
        };
        if let Some(key) = key {
            lock(&self.recent).put(key, result.clone());
        }
        result
    }

    fn entitlement_put(&self, phone: &Phone, proof: Proof) -> Result<Value, RpcError> {
        // 다른 폰 이름으로 된 증명이나 서명이 맞지 않는 증명은 받지 않는다.
        if proof.phone_id != phone.id || !verify_proof(&proof, &phone.pubkey, now_ms()) {
            return Err(RpcError::new("not_allowed", "invalid entitlement proof"));
        }
        let saved = serde_json::to_string(&proof).map_err(internal)?;
        self.store.kv_set("entitlement.proof", &saved).map_err(internal)?;
        (self.emit)("entitlement", Value::Null);
        Ok(json!({}))
    }

    /// 저장된 요금제 증명을 다시 검증해 지금 유효한 등급만 돌려준다.
    pub fn entitlement(&self) -> Option<Value> {
        let proof: Proof = serde_json::from_str(&self.store.kv_get("entitlement.proof").ok()??).ok()?;
        let pubkey = self.store.phone_pubkey(&proof.phone_id)?;
        verify_proof(&proof, &pubkey, now_ms()).then(|| json!({ "tier": proof.tier, "expiresAt": proof.expires_at, "issuedAt": proof.issued_at }))
    }

    async fn hue_proxy(&self, bridge_id: &str, method: &str, path: &str, body: Option<&Value>) -> Result<Value, RpcError> {
        let unlinked = || RpcError::new("not_allowed", "bridge is not linked on this computer");
        let snapshot: Value = self.store.kv_get("snapshot").map_err(internal)?.and_then(|raw| serde_json::from_str(&raw).ok()).unwrap_or(Value::Null);
        let ip = snapshot["bridges"].as_array().into_iter().flatten().find(|b| b["id"] == bridge_id).and_then(|b| b["ip"].as_str()).ok_or_else(unlinked)?.to_owned();
        let key = self.secrets.get(&format!("hue:{bridge_id}")).map_err(internal)?.ok_or_else(unlinked)?;
        let (status, body) = self.hue.request(&ip, method, path, body, Some(&key)).await.map_err(|code| RpcError::new("disconnected", code))?;
        Ok(json!({ "status": status, "body": body }))
    }

    // ── 이 컴퓨터 제어 ────────────────────────────────────────────────────

    pub async fn state(&self) -> Result<Value, RpcError> {
        let audio = match blocking(ocu_system::audio_state).await? {
            Ok(audio) => audio,
            // 소리 장치가 하나도 없는 컴퓨터. 앱 실행 같은 다른 기능은 계속 쓸 수 있어야 한다.
            Err(AudioError::Unavailable) => AudioState { outputs: Vec::new(), default_output_id: None, volume: 0, muted: false, mic_muted: None, can_switch_output: false },
            Err(err) => return Err(audio_error(err)),
        };
        let mut state = serde_json::to_value(audio).map_err(internal)?;
        let apps: Vec<Value> = self.store.apps().map_err(internal)?.into_iter().map(|a| json!({ "id": a.id, "name": a.name, "kind": a.kind })).collect();
        state["apps"] = apps.into();
        state["checkedAt"] = now_ms().into();
        Ok(state)
    }

    /// 상태가 달라졌으면 화면과 연결된 폰에 알린다.
    /// 등록 앱이 열리고·재생하고·멈추고·닫히는 걸 1.5초마다 보고, 바뀐 것만 화면에 알린다(자동화가 받는다).
    /// 처음 본 앱은 기준만 잡는다(등록하자마자 '열림'으로 자동화가 돌지 않게).
    pub async fn watch_apps(self: Arc<Self>) {
        let mut last: HashMap<String, ocu_system::AppState> = HashMap::new();
        let mut tick = tokio::time::interval(Duration::from_millis(1500));
        loop {
            tick.tick().await;
            let Ok(apps) = self.store.apps() else { continue };
            let watched: Vec<ocu_system::Watched> =
                apps.into_iter().map(|a| ocu_system::Watched { home: self.web_root.join(&a.id), id: a.id, kind: a.kind, target: a.target }).collect();
            let Ok(states) = blocking(move || ocu_system::app_states(&watched)).await else { continue };
            last.retain(|id, _| states.iter().any(|(s, _)| s == id));
            for (id, now) in states {
                let Some(before) = last.insert(id.clone(), now) else { continue };
                for signal in app_signals(before, now) {
                    (self.emit)("app-signal", json!({ "appId": id, "signal": signal }));
                }
            }
        }
    }

    pub async fn publish_state(&self) {
        let Ok(state) = self.state().await else {
            return;
        };
        let mut comparable = state.clone();
        comparable["checkedAt"] = Value::Null;
        {
            let mut last = lock(&self.last_state);
            if last.as_ref() == Some(&comparable) {
                return;
            }
            *last = Some(comparable);
        }
        (self.emit)("pc-state", state.clone());
        for link in lock(&self.links).values() {
            if let Some(text) = lock(&link.conn).event("state", state.clone()) {
                (link.out)(Out::Text(text));
            }
        }
    }

    /// 소리·앱 조작. 폰의 요청과 데스크톱 화면의 조작이 같은 길을 탄다.
    pub async fn execute(&self, call: Call) -> Result<Value, RpcError> {
        let result = match call {
            Call::StateGet => return self.state().await,
            Call::SetOutput { output_id } => blocking(move || ocu_system::set_output(&output_id)).await?.map_err(audio_error),
            Call::SetVolume { volume } => blocking(move || ocu_system::set_volume(volume)).await?.map_err(audio_error),
            Call::SetMute { muted } => blocking(move || ocu_system::set_mute(muted)).await?.map_err(audio_error),
            Call::SetMicMute { muted } => blocking(move || ocu_system::set_mic_mute(muted)).await?.map_err(audio_error),
            Call::AppLaunch { app_id } => {
                // 등록된 id가 아니면 실행하지 않는다. 경로는 저장소에서만 나온다.
                let app = self.store.app(&app_id).map_err(internal)?.ok_or_else(|| RpcError::new("not_allowed", "app is not registered on this computer"))?;
                let home = self.web_root.join(&app.id);
                let verified = blocking(move || {
                    // 이미 떠 있으면 새로 띄우지 않고 앞으로 가져온다(중복 실행 방지).
                    if ocu_system::launch_registered(&app.kind, &app.target, &home).map_err(internal)? == ocu_system::Launched::Focused {
                        return Ok(true);
                    }
                    if app.kind != "app" {
                        return Ok(false);
                    }
                    for _ in 0..10 {
                        if ocu_system::is_running(&app.target) {
                            return Ok(true);
                        }
                        std::thread::sleep(Duration::from_millis(400));
                    }
                    Ok::<bool, RpcError>(false)
                })
                .await??;
                return Ok(json!({ "verified": verified }));
            }
            _ => Err(RpcError::new("bad_request", "not a computer control request")),
        };
        self.publish_state().await;
        result.map(|()| json!({}))
    }

    /// 폰에 BLE 조명 조작을 부탁한다. 지정한 폰(없으면 연결된 아무 폰)이 연결돼 있어야 한다.
    pub async fn call_phone(&self, phone_id: Option<&str>, method: &str, params: Value) -> Result<Value, RpcError> {
        if !matches!(method, "light.set" | "light.get") {
            return Err(RpcError::new("bad_request", "not a phone request"));
        }
        let link = {
            let links = lock(&self.links);
            match phone_id {
                Some(id) => links.get(id).cloned(),
                None => links.values().next().cloned(),
            }
        }
        .ok_or_else(|| RpcError::new("phone_required", "phone app is not connected"))?;
        let id = format!("d{}", self.counter.fetch_add(1, Ordering::Relaxed));
        let (reply, answer) = oneshot::channel();
        lock(&self.waiting).insert(id.clone(), reply);
        match lock(&link.conn).request(&id, method, params) {
            Some(text) => (link.out)(Out::Text(text)),
            None => {
                lock(&self.waiting).remove(&id);
                return Err(RpcError::new("phone_required", "phone app is not connected"));
            }
        }
        match tokio::time::timeout(PHONE_REPLY_TIMEOUT, answer).await {
            Ok(Ok(result)) => result,
            _ => {
                lock(&self.waiting).remove(&id);
                Err(RpcError::new("timeout", "phone did not answer"))
            }
        }
    }

    // ── 로컬 서버 ─────────────────────────────────────────────────────────

    /// 정해 둔 포트가 쓰이고 있으면 빈 포트로 연다. 폰은 mDNS로 새 포트를 찾는다.
    pub async fn bind(&self, preferred: u16) -> std::io::Result<TcpListener> {
        let listener = match TcpListener::bind(("0.0.0.0", preferred)).await {
            Ok(listener) => listener,
            Err(_) if preferred != 0 => TcpListener::bind(("0.0.0.0", 0)).await?,
            Err(err) => return Err(err),
        };
        self.port.store(listener.local_addr()?.port(), Ordering::Relaxed);
        Ok(listener)
    }

    pub async fn serve(self: Arc<Self>, listener: TcpListener) {
        let slots = Arc::new(Semaphore::new(MAX_CONNECTIONS));
        loop {
            let Ok((stream, _)) = listener.accept().await else {
                // 파일 핸들 부족 같은 일시적 실패. 서버를 죽이지 않고 잠시 뒤 다시 받는다.
                tokio::time::sleep(Duration::from_millis(200)).await;
                continue;
            };
            // 동시 연결 수를 넘기면 받지 않고 닫는다.
            let Ok(slot) = slots.clone().try_acquire_owned() else {
                continue;
            };
            let hub = self.clone();
            tokio::spawn(async move {
                hub.client(stream).await;
                drop(slot);
            });
        }
    }

    async fn client(self: &Arc<Self>, stream: TcpStream) {
        let mut config = WebSocketConfig::default();
        config.max_message_size = Some(MAX_FRAME);
        config.max_frame_size = Some(MAX_FRAME);
        let Ok(socket) = tokio_tungstenite::accept_async_with_config(stream, Some(config)).await else {
            return;
        };
        let (mut sink, mut source) = socket.split();
        let (queue, mut outgoing) = mpsc::unbounded_channel::<Out>();
        let link = self.link(true, Box::new(move |out| drop(queue.send(out))));
        let writer = tokio::spawn(async move {
            let mut ping = tokio::time::interval(PING_EVERY);
            loop {
                let message = tokio::select! {
                    out = outgoing.recv() => match out {
                        Some(Out::Text(text)) => Message::Text(text),
                        Some(Out::Close) | None => break,
                    },
                    _ = ping.tick() => Message::Ping(Vec::new()),
                };
                if sink.send(message).await.is_err() {
                    break;
                }
            }
            let _ = sink.close().await;
        });
        loop {
            // 인증 전 연결은 hello를 빨리 끝내야 하고, 인증 후에는 주기적인 pong이 와야 한다.
            let limit = if lock(&link.conn).phone().is_some() { IDLE_TIMEOUT } else { HANDSHAKE_TIMEOUT };
            match tokio::time::timeout(limit, source.next()).await {
                Ok(Some(Ok(Message::Text(text)))) => {
                    if !self.on_text(&link, &text).await {
                        break;
                    }
                }
                Ok(Some(Ok(Message::Ping(_) | Message::Pong(_)))) => {}
                _ => break,
            }
        }
        self.unlink(&link);
        (link.out)(Out::Close);
        let _ = writer.await;
        // 닫기 프레임을 보낸 뒤 상대의 닫기 응답을 잠깐 받아 준다. 바로 끊으면 Windows는 RST를 보내고,
        // 상대가 아직 읽지 않은 마지막 메시지(예: 핸드셰이크 거절 사유)까지 버려진다.
        let _ = tokio::time::timeout(CLOSE_GRACE, async { while let Some(Ok(_)) = source.next().await {} }).await;
    }

    // ── 원격 릴레이 (Cloud Sync+) ─────────────────────────────────────────

    /// 폰이 넘겨준 릴레이 주소·토큰이 있으면 접속을 유지한다. 런타임 안에서 불러야 한다.
    /// 릴레이를 거쳐도 폰과의 암호화 세션은 같고, 릴레이는 내용을 읽을 수 없다.
    pub fn start_relay(self: &Arc<Self>) {
        let mut slot = lock(&self.relay);
        if let Some(old) = slot.take() {
            old.abort();
        }
        let grant: Value = match self.secrets.get("relay") {
            Ok(Some(raw)) => serde_json::from_str(&raw).unwrap_or(Value::Null),
            _ => return,
        };
        let (Some(url), Some(token)) = (grant["url"].as_str().map(str::to_owned), grant["token"].as_str().map(str::to_owned)) else {
            return;
        };
        let hub = self.clone();
        *slot = Some(tokio::spawn(async move {
            let mut wait = Duration::from_secs(5);
            loop {
                let started = Instant::now();
                let reason = hub.relay_session(&url, &token).await;
                hub.relay_up.store(false, Ordering::Relaxed);
                (hub.emit)("relay", json!({ "connected": false, "reason": reason }));
                if started.elapsed() > Duration::from_secs(60) {
                    wait = Duration::from_secs(5);
                }
                // 해제된 기기·만료된 구독이면 계속 거절되므로 간격을 늘려 가며 다시 시도한다.
                tokio::time::sleep(wait).await;
                wait = (wait * 2).min(Duration::from_secs(600));
            }
        }));
    }

    pub fn stop_relay(&self) -> Result<(), String> {
        if let Some(task) = lock(&self.relay).take() {
            task.abort();
        }
        self.relay_up.store(false, Ordering::Relaxed);
        (self.emit)("relay", json!({ "connected": false, "reason": "stopped" }));
        self.secrets.delete("relay")
    }

    async fn relay_session(self: &Arc<Self>, url: &str, token: &str) -> &'static str {
        let address = format!("{}/v1/relay", url.trim_end_matches('/').replacen("https://", "wss://", 1));
        let Ok(mut request) = address.into_client_request() else {
            return "bad_url";
        };
        let Ok(protocol) = format!("ocu1, {token}").parse() else {
            return "bad_token";
        };
        request.headers_mut().insert("Sec-WebSocket-Protocol", protocol);
        let Ok((socket, _)) = tokio_tungstenite::connect_async(request).await else {
            return "unreachable";
        };
        self.relay_up.store(true, Ordering::Relaxed);
        (self.emit)("relay", json!({ "connected": true }));
        let (mut sink, mut source) = socket.split();
        let (queue, mut outgoing) = mpsc::unbounded_channel::<String>();
        let mut peers: HashMap<String, Arc<Link>> = HashMap::new();
        let reason = loop {
            tokio::select! {
                out = outgoing.recv() => {
                    let Some(text) = out else { break "closed" };
                    if sink.send(Message::Text(text)).await.is_err() {
                        break "closed";
                    }
                }
                message = source.next() => match message {
                    Some(Ok(Message::Text(text))) => {
                        let Ok(envelope) = serde_json::from_str::<Value>(&text) else { continue };
                        let (Some(from), Some(inner)) = (envelope["from"].as_str(), envelope["d"].as_str()) else { continue };
                        let link = peers
                            .entry(from.to_owned())
                            .or_insert_with(|| {
                                let (queue, to) = (queue.clone(), from.to_owned());
                                self.link(false, Box::new(move |out| {
                                    if let Out::Text(d) = out {
                                        drop(queue.send(json!({ "to": to, "d": d }).to_string()));
                                    }
                                }))
                            })
                            .clone();
                        if !self.on_text(&link, inner).await {
                            self.unlink(&link);
                            peers.remove(from);
                        }
                    }
                    Some(Ok(Message::Ping(_) | Message::Pong(_))) => {}
                    _ => break "closed",
                },
            }
        };
        for link in peers.values() {
            self.unlink(link);
        }
        reason
    }
}

/// 앱 상태 변화 → 자동화 신호. 재생 중에 닫으면 멈춤과 닫힘을 둘 다 보낸다.
fn app_signals(before: ocu_system::AppState, now: ocu_system::AppState) -> &'static [&'static str] {
    use ocu_system::AppState::{Closed, Open, Playing};
    match (before, now) {
        (Closed, Open) => &["open"],
        (Closed, Playing) => &["open", "play"],
        (Open, Playing) => &["play"],
        (Playing, Open) => &["pause"],
        (Playing, Closed) => &["pause", "close"],
        (Open, Closed) => &["close"],
        _ => &[],
    }
}

#[cfg(test)]
mod signal_tests {
    use super::*;

    #[test]
    fn app_state_changes_become_automation_signals() {
        use ocu_system::AppState::{Closed, Open, Playing};
        assert_eq!(app_signals(Closed, Playing), ["open", "play"]);
        assert_eq!(app_signals(Playing, Open), ["pause"]);
        assert_eq!(app_signals(Playing, Closed), ["pause", "close"]);
        assert!(app_signals(Open, Open).is_empty());
    }
}
