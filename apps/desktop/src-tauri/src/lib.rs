//! ORVENIC Control Unit 데스크톱. 창·트레이·명령(화면 ↔ 허브)을 잇는다.

pub mod hub;
pub mod hue;
pub mod store;

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use mdns_sd::{ServiceDaemon, ServiceInfo};
use ocu_link::{Call, Identity, RpcError};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::window::{Effect, EffectsBuilder};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_positioner::{Position, WindowExt};

use hub::{now_ms, Hub, Secrets};
use store::AppEntry;

const KEYCHAIN_SERVICE: &str = "com.orvenic.controlunit";
/// 화면이 직접 읽고 쓸 수 있는 저장 키. 그 밖의 키는 Rust 쪽만 다룬다.
const UI_KEYS: [&str; 2] = ["snapshot", "entitlement"];
const MAX_UI_VALUE: usize = 4 * 1024 * 1024;

struct Keychain;

impl Secrets for Keychain {
    fn get(&self, name: &str) -> Result<Option<String>, String> {
        match keyring::Entry::new(KEYCHAIN_SERVICE, name).and_then(|entry| entry.get_password()) {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(err) => Err(err.to_string()),
        }
    }
    fn set(&self, name: &str, value: &str) -> Result<(), String> {
        keyring::Entry::new(KEYCHAIN_SERVICE, name).and_then(|entry| entry.set_password(value)).map_err(|err| err.to_string())
    }
    fn delete(&self, name: &str) -> Result<(), String> {
        match keyring::Entry::new(KEYCHAIN_SERVICE, name).and_then(|entry| entry.delete_credential()) {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(err) => Err(err.to_string()),
        }
    }
}

/// 이 컴퓨터의 식별키. 처음 실행할 때만 만든다.
/// 키체인을 읽지 못했을 때 새로 만들면 기존 페어링이 전부 깨지므로, "없음"일 때만 만든다.
fn load_identity(secrets: &dyn Secrets) -> Result<Identity, String> {
    match secrets.get("identity")? {
        Some(saved) => {
            let secret: [u8; 32] = hex::decode(saved).ok().and_then(|bytes| bytes.try_into().ok()).ok_or("identity key in the keychain is damaged")?;
            Ok(Identity::from_secret(secret))
        }
        None => {
            let identity = Identity::generate();
            secrets.set("identity", &hex::encode(identity.secret()))?;
            Ok(identity)
        }
    }
}

#[derive(Debug, Serialize)]
struct CmdError {
    code: String,
    msg: String,
}

impl From<RpcError> for CmdError {
    fn from(err: RpcError) -> Self {
        Self { code: err.code.into(), msg: err.msg }
    }
}
impl From<String> for CmdError {
    fn from(msg: String) -> Self {
        Self { code: "internal".into(), msg }
    }
}
impl From<&'static str> for CmdError {
    fn from(code: &'static str) -> Self {
        Self { code: code.into(), msg: code.into() }
    }
}

type Cmd<T> = Result<T, CmdError>;
type HubState<'a> = State<'a, Arc<Hub>>;

struct Mdns(ServiceDaemon);

// ── 명령: 페어링 ─────────────────────────────────────────────────────────

#[tauri::command]
fn device_info(hub: HubState) -> Value {
    hub.info()
}

#[tauri::command]
fn pairing_start(hub: HubState) -> Cmd<Value> {
    Ok(hub.pairing_start()?)
}

#[tauri::command]
fn pairing_stop(hub: HubState) {
    hub.pairing_stop();
}

#[tauri::command]
fn phones_list(hub: HubState) -> Cmd<Value> {
    Ok(hub.phones()?)
}

#[tauri::command]
fn phone_remove(hub: HubState, id: String) -> Cmd<()> {
    Ok(hub.forget_phone(&id)?)
}

// ── 명령: 이 컴퓨터 ───────────────────────────────────────────────────────

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum PcAction {
    State,
    SetOutput {
        #[serde(rename = "outputId")]
        output_id: String,
    },
    SetVolume {
        volume: u8,
    },
    SetMute {
        muted: bool,
    },
    SetMicMute {
        muted: bool,
    },
    Launch {
        #[serde(rename = "appId")]
        app_id: String,
    },
}

#[tauri::command]
async fn pc(hub: HubState<'_>, action: PcAction) -> Cmd<Value> {
    let call = match action {
        PcAction::State => Call::StateGet,
        PcAction::SetOutput { output_id } => Call::SetOutput { output_id },
        PcAction::SetVolume { volume } => Call::SetVolume { volume: volume.min(100) },
        PcAction::SetMute { muted } => Call::SetMute { muted },
        PcAction::SetMicMute { muted } => Call::SetMicMute { muted },
        PcAction::Launch { app_id } => Call::AppLaunch { app_id },
    };
    Ok(hub.execute(call).await?)
}

#[tauri::command]
fn open_sound_settings() -> Cmd<()> {
    ocu_system::open_sound_settings().map_err(|err| err.to_string().into())
}

#[tauri::command]
fn apps_list(hub: HubState) -> Cmd<Vec<AppEntry>> {
    Ok(hub.store.apps()?)
}

/// 실행을 허용할 앱을 등록한다. 등록은 이 컴퓨터 화면에서만 할 수 있고 폰에서는 할 수 없다.
#[tauri::command]
async fn app_add(hub: HubState<'_>, name: String, kind: String, target: String) -> Cmd<AppEntry> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 60 {
        return Err("invalid_name".into());
    }
    let target = ocu_system::validate_target(&kind, target.trim())?;
    let entry = AppEntry { id: uuid::Uuid::new_v4().to_string(), name: name.to_owned(), kind, target };
    hub.store.app_put(&entry)?;
    hub.publish_state().await;
    Ok(entry)
}

#[tauri::command]
async fn app_remove(hub: HubState<'_>, id: String) -> Cmd<()> {
    // 등록된 id일 때만 그 웹 앱 폴더를 지운다(id로 다른 경로를 가리키지 못하게).
    if hub.store.app(&id)?.is_some_and(|a| a.kind == "url") {
        ocu_system::forget_web(&hub.web_root.join(&id)).map_err(|e| e.to_string())?;
    }
    hub.store.app_remove(&id)?;
    hub.publish_state().await;
    Ok(())
}

// ── 명령: 저장 ───────────────────────────────────────────────────────────

#[tauri::command]
fn kv_get(hub: HubState, key: String) -> Cmd<Option<String>> {
    if !UI_KEYS.contains(&key.as_str()) {
        return Err("not_allowed".into());
    }
    Ok(hub.store.kv_get(&key)?)
}

#[tauri::command]
fn kv_set(app: AppHandle, window: tauri::Window, hub: HubState, key: String, value: String) -> Cmd<()> {
    if !UI_KEYS.contains(&key.as_str()) || value.len() > MAX_UI_VALUE {
        return Err("not_allowed".into());
    }
    hub.store.kv_set(&key, &value)?;
    // 다른 창(메인 ↔ 트레이 플라이아웃)이 같은 데이터를 다시 읽도록 알린다.
    let _ = app.emit("kv", json!({ "key": key, "from": window.label() }));
    Ok(())
}

/// 화면이 떠 있지 않을 때 폰이 보낸 즐겨찾기를 한 번 꺼내 준다.
#[tauri::command]
fn favorites_take(hub: HubState) -> Cmd<Option<Value>> {
    let Some(raw) = hub.store.kv_get("favorites.pending")? else {
        return Ok(None);
    };
    hub.store.kv_delete("favorites.pending")?;
    Ok(serde_json::from_str(&raw).ok())
}

#[tauri::command]
fn entitlement_get(hub: HubState) -> Option<Value> {
    hub.entitlement()
}

// ── 명령: 조명 ───────────────────────────────────────────────────────────

fn bridge_secret(bridge_id: &str) -> Cmd<String> {
    let valid = !bridge_id.is_empty() && bridge_id.len() <= 32 && bridge_id.bytes().all(|b| b.is_ascii_hexdigit());
    valid.then(|| format!("hue:{}", bridge_id.to_lowercase())).ok_or_else(|| "bad_request".into())
}

#[tauri::command]
async fn hue_request(hub: HubState<'_>, ip: String, method: String, path: String, body: Option<Value>, app_key: Option<String>) -> Cmd<Value> {
    let (status, body) = hub.hue.request(&ip, &method, &path, body.as_ref(), app_key.as_deref()).await?;
    Ok(json!({ "status": status, "body": body }))
}

#[tauri::command]
fn hue_key_get(hub: HubState, bridge_id: String) -> Cmd<Option<String>> {
    Ok(hub.secrets.get(&bridge_secret(&bridge_id)?)?)
}

#[tauri::command]
fn hue_key_set(hub: HubState, bridge_id: String, key: String) -> Cmd<()> {
    if key.is_empty() || key.len() > 200 {
        return Err("bad_request".into());
    }
    Ok(hub.secrets.set(&bridge_secret(&bridge_id)?, &key)?)
}

#[tauri::command]
fn hue_key_delete(hub: HubState, bridge_id: String) -> Cmd<()> {
    Ok(hub.secrets.delete(&bridge_secret(&bridge_id)?)?)
}

#[tauri::command]
async fn hue_discover(mdns: State<'_, Mdns>) -> Cmd<Vec<Value>> {
    let daemon = mdns.0.clone();
    tauri::async_runtime::spawn_blocking(move || hue::discover(&daemon, Duration::from_secs(3))).await.map_err(|err| err.to_string().into())
}

/// BLE 조명은 폰이 대신 조작한다.
#[tauri::command]
async fn phone_call(hub: HubState<'_>, phone_id: Option<String>, method: String, params: Value) -> Cmd<Value> {
    Ok(hub.call_phone(phone_id.as_deref(), &method, params).await?)
}

#[tauri::command]
fn relay_stop(hub: HubState) -> Cmd<()> {
    Ok(hub.stop_relay()?)
}

// ── 창과 트레이 ───────────────────────────────────────────────────────────

static FLYOUT_HIDDEN_AT: AtomicI64 = AtomicI64::new(0);

fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn toggle_flyout(app: &AppHandle) {
    let Some(window) = app.get_webview_window("flyout") else {
        return;
    };
    // 떠 있는 상태에서 트레이를 누르면 포커스를 잃어 먼저 닫힌다. 그 직후의 클릭으로 다시 열지 않는다.
    if window.is_visible().unwrap_or(false) || now_ms() - FLYOUT_HIDDEN_AT.load(Ordering::Relaxed) < 250 {
        let _ = window.hide();
        return;
    }
    // Windows는 트레이가 아래에, macOS는 메뉴 막대가 위에 있다.
    let position = if cfg!(target_os = "macos") { Position::TrayBottomCenter } else { Position::TrayCenter };
    let _ = window.move_window(position);
    let _ = window.show();
    let _ = window.set_focus();
}

fn tray_menu(app: &AppHandle, open: &str, quit: &str) -> tauri::Result<Menu<tauri::Wry>> {
    let open = MenuItem::with_id(app, "open", open, true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", quit, true, None::<&str>)?;
    Menu::with_items(app, &[&open, &quit])
}

/// 트레이 메뉴 문구를 화면의 언어 설정에 맞춘다.
#[tauri::command]
fn tray_labels(app: AppHandle, open: String, quit: String) -> Cmd<()> {
    let menu = tray_menu(&app, &open, &quit).map_err(|err| err.to_string())?;
    if let Some(tray) = app.tray_by_id("tray") {
        tray.set_menu(Some(menu)).map_err(|err| err.to_string())?;
    }
    Ok(())
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    // macOS는 메뉴 막대 색에 맞춰 칠해지는 단색 아이콘, Windows는 어두운 작업 표시줄에서 보이는 밝은 아이콘
    let builder = TrayIconBuilder::with_id("tray");
    #[cfg(target_os = "macos")]
    let builder = builder.icon_templated(Image::from_bytes(include_bytes!("../icons/tray-template.png"))?);
    #[cfg(not(target_os = "macos"))]
    let builder = builder.icon(Image::from_bytes(include_bytes!("../icons/tray.png"))?);
    builder
        .tooltip("ORVENIC Control Unit")
        .menu(&tray_menu(app, "Open Control Unit", "Quit")?)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_main(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            tauri_plugin_positioner::on_tray_event(tray.app_handle(), &event);
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                toggle_flyout(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

fn build_flyout(app: &AppHandle) -> tauri::Result<()> {
    WebviewWindowBuilder::new(app, "flyout", WebviewUrl::App("index.html".into()))
        .title("Control Unit")
        .inner_size(344.0, 520.0)
        .resizable(false)
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false)
        .shadow(true)
        .effects(EffectsBuilder::new().effects([Effect::Popover, Effect::Acrylic]).radius(14.0).build())
        .build()?;
    Ok(())
}

fn advertise(mdns: &ServiceDaemon, hub: &Hub) {
    // 같은 네트워크의 폰이 QR 없이도 이 컴퓨터의 현재 주소·포트를 찾도록 알린다. 실패해도 QR의 주소로 연결된다.
    let host = format!("ocu-{}.local.", hub.device_id.chars().take(8).collect::<String>());
    let name = hub.device_name.replace('.', "-");
    let properties = [("id", hub.device_id.as_str()), ("v", "1"), ("platform", Hub::platform())];
    if let Ok(info) = ServiceInfo::new("_orvenic-cu._tcp.local.", &name, &host, "", hub.port(), &properties[..]) {
        let _ = mdns.register(info.enable_addr_auto());
    }
}

/// 번들 ID를 com.orvenic.controlunit.desktop → com.orvenic.deskshift로 바꾸면서 데이터 폴더도 바뀌었다.
/// 새 폴더에 DB가 없고 예전 폴더에 있으면 복사해 온다(등록한 앱·연결한 폰·기기 id 유지). 예전 폴더는 지우지 않는다.
fn migrate_old_identifier(dir: &std::path::Path) {
    let new_db = dir.join("control-unit.db");
    let old_db = dir.with_file_name("com.orvenic.controlunit.desktop").join("control-unit.db");
    if new_db.exists() || !old_db.exists() {
        return;
    }
    for suffix in ["", "-wal", "-shm"] {
        let from = old_db.with_file_name(format!("control-unit.db{suffix}"));
        if from.exists() {
            if let Err(err) = std::fs::copy(&from, dir.join(format!("control-unit.db{suffix}"))) {
                eprintln!("migrate {}: {err}", from.display());
            }
        }
    }
}

fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let dir = app.path().app_data_dir()?;
    std::fs::create_dir_all(&dir)?;
    migrate_old_identifier(&dir);
    let store = store::Store::open(&dir.join("control-unit.db"))?;
    let device_id = match store.kv_get("device.id")? {
        Some(id) => id,
        None => {
            let id = uuid::Uuid::new_v4().to_string();
            store.kv_set("device.id", &id)?;
            id
        }
    };
    let identity = load_identity(&Keychain)?;
    let handle = app.handle().clone();
    let emit: hub::Emit = Box::new(move |event, payload| drop(handle.emit(event, payload)));
    let web_root = app.path().app_local_data_dir()?.join("webapps");
    let hub = Hub::new(device_id, ocu_system::host_name(), identity, store, Box::new(Keychain), web_root, emit)?;
    let mdns = ServiceDaemon::new()?;
    app.manage(hub.clone());
    app.manage(Mdns(mdns.clone()));

    let handle = app.handle().clone();
    tauri::async_runtime::spawn(async move {
        let listener = match hub.bind(hub::DEFAULT_PORT).await {
            Ok(listener) => listener,
            Err(err) => {
                let _ = handle.emit("server-error", err.to_string());
                return;
            }
        };
        advertise(&mdns, &hub);
        hub.start_relay();
        tokio::spawn(hub.clone().watch_apps());
        let watcher = hub.clone();
        tokio::spawn(async move {
            // 다른 앱이나 키보드로 바꾼 음량·출력도 화면과 폰에 반영한다.
            let mut tick = tokio::time::interval(Duration::from_secs(3));
            loop {
                tick.tick().await;
                watcher.publish_state().await;
            }
        });
        hub.serve(listener).await;
    });

    build_tray(app.handle())?;
    build_flyout(app.handle())?;
    // 로그인할 때 자동으로 켜진 경우에는 창을 띄우지 않고 트레이에만 머문다.
    if !std::env::args().any(|arg| arg == "--hidden") {
        show_main(app.handle());
    }
    Ok(())
}

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show_main(app)))
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, Some(vec!["--hidden"])))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_positioner::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            device_info,
            pairing_start,
            pairing_stop,
            phones_list,
            phone_remove,
            pc,
            open_sound_settings,
            apps_list,
            app_add,
            app_remove,
            kv_get,
            kv_set,
            favorites_take,
            entitlement_get,
            hue_request,
            hue_key_get,
            hue_key_set,
            hue_key_delete,
            hue_discover,
            phone_call,
            relay_stop,
            tray_labels,
        ])
        .setup(setup)
        .on_window_event(|window, event| match event {
            // 창을 닫아도 끝내지 않고 트레이에 남는다. 폰의 요청은 계속 받는다.
            WindowEvent::CloseRequested { api, .. } if window.label() == "main" => {
                api.prevent_close();
                let _ = window.hide();
            }
            WindowEvent::Focused(false) if window.label() == "flyout" => {
                FLYOUT_HIDDEN_AT.store(now_ms(), Ordering::Relaxed);
                let _ = window.hide();
            }
            _ => {}
        })
        .build(tauri::generate_context!())
        .expect("failed to start ORVENIC Control Unit");
    app.run(|app, event| {
        // macOS: Dock 아이콘을 누르면 창을 다시 연다.
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = event {
            show_main(app);
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (app, event);
    });
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::sync::Mutex;

    use super::*;

    #[derive(Default)]
    struct Memory(Mutex<HashMap<String, String>>, bool);

    impl Secrets for Memory {
        fn get(&self, name: &str) -> Result<Option<String>, String> {
            if self.1 {
                return Err("keychain is locked".into());
            }
            Ok(self.0.lock().unwrap().get(name).cloned())
        }
        fn set(&self, name: &str, value: &str) -> Result<(), String> {
            self.0.lock().unwrap().insert(name.into(), value.into());
            Ok(())
        }
        fn delete(&self, name: &str) -> Result<(), String> {
            self.0.lock().unwrap().remove(name);
            Ok(())
        }
    }

    #[test]
    fn identity_is_created_once_and_never_replaced_when_the_keychain_fails() {
        let secrets = Memory::default();
        let first = load_identity(&secrets).unwrap().public_hex();
        assert_eq!(load_identity(&secrets).unwrap().public_hex(), first);

        let locked = Memory(Mutex::new(HashMap::new()), true);
        assert!(load_identity(&locked).is_err());
        assert!(locked.0.lock().unwrap().is_empty(), "읽기 실패 때 새 키를 써서는 안 된다");

        secrets.set("identity", "not-hex").unwrap();
        assert!(load_identity(&secrets).is_err());
        assert_eq!(secrets.get("identity").unwrap().as_deref(), Some("not-hex"));
    }

    #[test]
    fn bridge_key_names_accept_only_bridge_ids() {
        assert_eq!(bridge_secret("ECB5FAFFFE0A1B2C").unwrap(), "hue:ecb5fafffe0a1b2c");
        assert!(bridge_secret("identity").is_err());
        assert!(bridge_secret("../relay").is_err());
        assert!(bridge_secret("").is_err());
    }
}
