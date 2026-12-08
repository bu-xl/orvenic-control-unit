//! 이 컴퓨터의 소리 장치와 등록 앱 제어. OS별 구현은 audio_*.rs에 있다.

use std::path::Path;

use serde::Serialize;

#[cfg(target_os = "macos")]
#[path = "audio_macos.rs"]
mod audio;
#[cfg(windows)]
#[path = "audio_windows.rs"]
mod audio;
#[cfg(not(any(target_os = "macos", windows)))]
mod audio {
    //! Control Unit 데스크톱은 Windows 11과 macOS만 지원한다.
    use super::{AudioError, AudioState};
    pub fn state() -> Result<AudioState, AudioError> {
        Err(AudioError::Unsupported)
    }
    pub fn set_output(_: &str) -> Result<(), AudioError> {
        Err(AudioError::Unsupported)
    }
    pub fn set_volume(_: u8) -> Result<(), AudioError> {
        Err(AudioError::Unsupported)
    }
    pub fn set_mute(_: bool) -> Result<(), AudioError> {
        Err(AudioError::Unsupported)
    }
    pub fn set_mic_mute(_: bool) -> Result<(), AudioError> {
        Err(AudioError::Unsupported)
    }
    pub const SOUND_SETTINGS: &str = "";
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Output {
    /// OS가 주는 안정적인 식별자 (Windows endpoint id, macOS device UID)
    pub id: String,
    pub name: String,
    /// speaker | headset | hdmi | other
    pub kind: &'static str,
    pub connected: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioState {
    pub outputs: Vec<Output>,
    pub default_output_id: Option<String>,
    pub volume: u8,
    pub muted: bool,
    /// None = 입력 장치 없음
    pub mic_muted: Option<bool>,
    /// false면 이 PC에서는 기본 출력을 바꿀 수 없다 → `PC 소리 설정 열기`로 안내
    pub can_switch_output: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub enum AudioError {
    /// 그 장치가 지금 연결돼 있지 않다
    Unavailable,
    /// 이 장치·OS가 그 조작을 지원하지 않는다 (예: 음량 조절이 없는 HDMI 출력)
    Unsupported,
    Os(String),
}

pub fn audio_state() -> Result<AudioState, AudioError> {
    audio::state()
}
pub fn set_output(id: &str) -> Result<(), AudioError> {
    audio::set_output(id)
}
pub fn set_volume(volume: u8) -> Result<(), AudioError> {
    audio::set_volume(volume.min(100))
}
pub fn set_mute(muted: bool) -> Result<(), AudioError> {
    audio::set_mute(muted)
}
pub fn set_mic_mute(muted: bool) -> Result<(), AudioError> {
    audio::set_mic_mute(muted)
}

/// 페어링 화면과 폰에 보일 이 컴퓨터의 이름
pub fn host_name() -> String {
    let name = sysinfo::System::host_name().unwrap_or_default();
    let name = name.trim().trim_end_matches(".local");
    if name.is_empty() {
        "Computer".to_owned()
    } else {
        name.chars().take(60).collect()
    }
}

/// 기본 출력 전환을 지원하지 않는 PC를 위한 안내 경로
pub fn open_sound_settings() -> std::io::Result<()> {
    open::that_detached(audio::SOUND_SETTINGS)
}

/// 등록 가능한 대상인지 확인하고 저장할 형태로 돌려준다.
/// Windows의 canonicalize()는 `\\?\C:\...`(verbatim) 경로를 돌려준다. 프로세스 목록은 `C:\...`라 그대로 비교하면 어긋난다.
fn plain_path(path: &str) -> String {
    if let Some(rest) = path.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else {
        path.strip_prefix(r"\\?\").unwrap_or(path).to_owned()
    }
}

/// 앱은 이 컴퓨터에 실제로 있는 실행 파일·앱 번들이어야 하고, 주소는 http(s)만 받는다.
pub fn validate_target(kind: &str, target: &str) -> Result<String, &'static str> {
    match kind {
        "url" => {
            let ok = (target.starts_with("https://") || target.starts_with("http://")) && target.len() <= 2000 && !target.contains(char::is_whitespace);
            ok.then(|| target.to_owned()).ok_or("invalid_url")
        }
        "app" => {
            let path = Path::new(target).canonicalize().map_err(|_| "not_found")?;
            let ext = path.extension().and_then(|e| e.to_str()).unwrap_or_default().to_ascii_lowercase();
            let allowed: &[&str] = if cfg!(windows) { &["exe", "lnk"] } else { &["app"] };
            if !allowed.contains(&ext.as_str()) {
                return Err("not_an_app");
            }
            path.to_str().map(plain_path).ok_or("not_found")
        }
        _ => Err("invalid_kind"),
    }
}

mod launch;
mod media;
pub use launch::{forget_web, launch_registered, Launched};
pub use media::{app_states, AppState, Watched};

/// 등록 앱이 떠 있는지 프로세스 목록으로 확인한다. 바로가기(.lnk)와 주소는 확인할 수 없어 false.
pub fn is_running(target: &str) -> bool {
    running_pid(target).is_some()
}

fn running_pid(target: &str) -> Option<sysinfo::Pid> {
    use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
    // 예전에 verbatim 경로로 저장된 대상도 맞도록 비교 전에 다시 정리한다.
    let target_plain = plain_path(target);
    let target = Path::new(&target_plain);
    let mut system = System::new();
    system.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing().with_exe(UpdateKind::OnlyIfNotSet));
    system.processes().iter().find_map(|(pid, p)| {
        let exe = p.exe()?;
        let hit = if cfg!(windows) {
            plain_path(&exe.to_string_lossy()).eq_ignore_ascii_case(&target_plain)
        } else {
            // macOS 앱 번들: /Applications/X.app/Contents/MacOS/x
            exe.starts_with(target)
        };
        hit.then_some(*pid)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_real_apps_and_web_addresses_can_be_registered() {
        assert_eq!(validate_target("url", "https://store.steampowered.com"), Ok("https://store.steampowered.com".into()));
        for bad in ["file:///etc/passwd", "javascript:alert(1)", "steam://run/1", "https://a b", "cmd /c calc"] {
            assert_eq!(validate_target("url", bad), Err("invalid_url"), "{bad}");
        }
        assert_eq!(validate_target("app", "/definitely/not/here.app"), Err("not_found"));
        assert_eq!(validate_target("script", "x"), Err("invalid_kind"));
        // 존재하지만 앱이 아닌 파일
        let manifest = concat!(env!("CARGO_MANIFEST_DIR"), "/Cargo.toml");
        assert_eq!(validate_target("app", manifest), Err("not_an_app"));
        #[cfg(target_os = "macos")]
        assert!(validate_target("app", "/System/Applications/Calculator.app").is_ok());
    }

    #[test]
    fn running_check_sees_this_test_process_but_not_a_missing_app() {
        assert!(!is_running("/Applications/Definitely Not Installed.app"));
        let me = std::env::current_exe().unwrap().canonicalize().unwrap();
        let target = if cfg!(windows) { me.clone() } else { me.parent().unwrap().to_path_buf() };
        assert!(is_running(target.to_str().unwrap()));
    }

    #[test]
    fn verbatim_windows_paths_compare_as_plain_paths() {
        assert_eq!(plain_path(r"\\?\C:\Games\Steam\steam.exe"), r"C:\Games\Steam\steam.exe");
        assert_eq!(plain_path(r"\\?\UNC\nas\apps\x.exe"), r"\\nas\apps\x.exe");
        assert_eq!(plain_path("/Applications/Calculator.app"), "/Applications/Calculator.app");
    }

    /// 실제 장치를 읽는다. 값을 바꾸지 않도록 지금 값을 그대로 다시 쓴다.
    #[cfg(any(target_os = "macos", windows))]
    #[test]
    fn reads_real_devices_and_rewrites_current_values() {
        let state = match audio_state() {
            Ok(state) => state,
            // 소리 장치가 없는 CI 러너
            Err(AudioError::Unavailable) => return eprintln!("no audio device on this machine; skipped"),
            Err(err) => panic!("{err:?}"),
        };
        eprintln!("{state:#?}");
        assert!(state.volume <= 100);
        let default = state.default_output_id.clone().expect("default output");
        assert!(state.outputs.iter().any(|o| o.id == default && o.connected));
        assert_eq!(set_output("no-such-device-id"), Err(AudioError::Unavailable));
        if state.can_switch_output {
            set_output(&default).unwrap();
        }
        match set_volume(state.volume) {
            Ok(()) => assert!(audio_state().unwrap().volume.abs_diff(state.volume) <= 1),
            Err(AudioError::Unsupported) => {}
            Err(err) => panic!("{err:?}"),
        }
        assert!(matches!(set_mute(state.muted), Ok(()) | Err(AudioError::Unsupported)));
        if let Some(mic) = state.mic_muted {
            assert!(matches!(set_mic_mute(mic), Ok(()) | Err(AudioError::Unsupported)));
        }
    }
}
