//! 등록한 앱·웹 앱이 열려 있는지, 지금 재생 중인지. 자동화(재생하면 조명 낮추기 등)의 신호가 된다.
//!
//! 맥: 시스템의 '지금 재생 중'(MediaRemote, 비공개 프레임워크) → 재생 중인 프로세스 pid. 웹 앱은 브라우저
//!     본체 pid가 잡히므로(실험으로 확인) 넷플릭스 웹 앱과 일반 크롬 창을 구분한다.
//! 윈도우: 시스템 미디어 컨트롤(SMTC)의 현재 세션 → 앱 id 문자열. pid가 없어 실행 파일 이름으로 근사 매칭한다
//!     (웹 앱은 같은 브라우저의 다른 창과 구분하지 못한다).

use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AppState {
    Closed,
    Open,
    Playing,
}

pub struct Watched {
    pub id: String,
    pub kind: String,
    pub target: String,
    /// 웹 앱 전용 폴더(launch_registered와 같은 값)
    pub home: PathBuf,
}

/// 등록 앱마다 지금 상태. ponytail: 앱마다 프로세스 목록을 새로 읽는다(등록 앱이 수십 개면 한 번 읽어 나눠 쓰도록).
pub fn app_states(apps: &[Watched]) -> Vec<(String, AppState)> {
    let playing = now_playing();
    apps.iter()
        .map(|app| {
            let pid = if app.kind == "url" { crate::launch::web_pid(&app.home.join("profile")) } else { crate::running_pid(&app.target) };
            let state = match pid {
                None => AppState::Closed,
                Some(pid) if playing.as_ref().is_some_and(|np| np.matches(pid.as_u32(), app)) => AppState::Playing,
                Some(_) => AppState::Open,
            };
            (app.id.clone(), state)
        })
        .collect()
}

/// 지금 재생 중인 미디어의 주인. 재생 중이 아니면 None.
#[derive(Debug)]
struct NowPlaying {
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    pid: Option<u32>,
    #[cfg_attr(not(windows), allow(dead_code))]
    app_id: Option<String>,
}

impl NowPlaying {
    fn matches(&self, pid: u32, app: &Watched) -> bool {
        if let Some(p) = self.pid {
            return p == pid;
        }
        let Some(aumid) = self.app_id.as_deref().map(str::to_ascii_lowercase) else { return false };
        // 윈도우 근사 매칭: 앱은 실행 파일 이름, 웹 앱은 크롬 계열 브라우저 이름이 앱 id에 들어 있으면.
        let stems: Vec<String> = if app.kind == "url" {
            ["chrome", "msedge", "brave"].map(String::from).to_vec()
        } else {
            // 저장된 경로는 그 PC의 것이라 구분자를 둘 다 본다.
            let file = app.target.rsplit(['/', '\\']).next().unwrap_or_default();
            vec![Path::new(file).file_stem().map(|s| s.to_string_lossy().to_ascii_lowercase()).unwrap_or_default()]
        };
        stems.iter().any(|s| !s.is_empty() && aumid.contains(s.as_str()))
    }
}

#[cfg(target_os = "macos")]
fn now_playing() -> Option<NowPlaying> {
    use block2::RcBlock;
    use std::ffi::{c_char, c_void};
    use std::sync::mpsc;
    use std::time::Duration;

    extern "C" {
        fn dlopen(path: *const c_char, mode: i32) -> *mut c_void;
        fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
        fn dispatch_get_global_queue(identifier: isize, flags: usize) -> *mut c_void;
    }
    type GetPid = unsafe extern "C" fn(*mut c_void, &block2::Block<dyn Fn(i32)>);
    // ObjC BOOL은 1바이트(arm64: bool, x86_64: signed char) → u8로 받아 0이 아니면 참.
    type GetPlaying = unsafe extern "C" fn(*mut c_void, &block2::Block<dyn Fn(u8)>);

    unsafe {
        let lib = dlopen(c"/System/Library/PrivateFrameworks/MediaRemote.framework/MediaRemote".as_ptr(), 1);
        if lib.is_null() {
            return None;
        }
        let pid_fn = dlsym(lib, c"MRMediaRemoteGetNowPlayingApplicationPID".as_ptr());
        let playing_fn = dlsym(lib, c"MRMediaRemoteGetNowPlayingApplicationIsPlaying".as_ptr());
        if pid_fn.is_null() || playing_fn.is_null() {
            return None;
        }
        let queue = dispatch_get_global_queue(0, 0);
        let wait = Duration::from_secs(1);

        let (tx, rx) = mpsc::channel();
        let block = RcBlock::new(move |playing: u8| { let _ = tx.send(playing != 0); });
        std::mem::transmute::<*mut c_void, GetPlaying>(playing_fn)(queue, &block);
        if !rx.recv_timeout(wait).ok()? {
            return None;
        }
        let (tx, rx) = mpsc::channel();
        let block = RcBlock::new(move |pid: i32| { let _ = tx.send(pid); });
        std::mem::transmute::<*mut c_void, GetPid>(pid_fn)(queue, &block);
        let pid = rx.recv_timeout(wait).ok().filter(|p| *p > 0)?;
        Some(NowPlaying { pid: Some(pid as u32), app_id: None })
    }
}

#[cfg(windows)]
fn now_playing() -> Option<NowPlaying> {
    use windows::Media::Control::{GlobalSystemMediaTransportControlsSessionManager as Manager, GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status};
    use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};
    // 이미 초기화된 스레드면 실패를 돌려주지만 그대로 써도 된다.
    let _ = unsafe { RoInitialize(RO_INIT_MULTITHREADED) };
    let session = Manager::RequestAsync().ok()?.get().ok()?.GetCurrentSession().ok()?;
    if session.GetPlaybackInfo().ok()?.PlaybackStatus().ok()? != Status::Playing {
        return None;
    }
    Some(NowPlaying { pid: None, app_id: Some(session.SourceAppUserModelId().ok()?.to_string()) })
}

#[cfg(not(any(target_os = "macos", windows)))]
fn now_playing() -> Option<NowPlaying> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_apps_are_closed_and_reading_now_playing_does_not_hang() {
        let apps = [Watched { id: "x".into(), kind: "app".into(), target: "/Applications/Definitely Not Installed.app".into(), home: PathBuf::new() }];
        let started = std::time::Instant::now();
        assert_eq!(app_states(&apps), vec![("x".to_string(), AppState::Closed)]);
        assert!(started.elapsed() < std::time::Duration::from_secs(3));
    }

    #[test]
    fn windows_style_matching_uses_exe_and_browser_names() {
        let np = NowPlaying { pid: None, app_id: Some("Spotify.exe".into()) };
        let spotify = Watched { id: "s".into(), kind: "app".into(), target: r"C:\Apps\Spotify.exe".into(), home: PathBuf::new() };
        assert!(np.matches(1, &spotify));
        let web = Watched { id: "n".into(), kind: "url".into(), target: "https://netflix.com".into(), home: PathBuf::new() };
        assert!(!np.matches(1, &web));
        assert!(NowPlaying { pid: None, app_id: Some("Chrome".into()) }.matches(1, &web));
        assert!(NowPlaying { pid: Some(7), app_id: None }.matches(7, &web));
        assert!(!NowPlaying { pid: Some(7), app_id: None }.matches(8, &web));
    }
}
