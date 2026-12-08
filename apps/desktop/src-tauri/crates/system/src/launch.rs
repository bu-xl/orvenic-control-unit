//! 등록한 앱·웹 앱 실행. 이미 떠 있으면 새로 띄우지 않고 앞으로 가져온다.
//!
//! 웹 주소는 크롬 계열 브라우저의 앱 창(주소창·탭 없는 창)으로 연다. 웹 앱마다 전용 프로필 폴더를 써서
//! 로그인이 유지되고, 그 프로필을 쓰는 브라우저 프로세스가 있으면 "이미 실행 중"으로 본다.
//! 맥은 백그라운드 프로그램이 다른 앱을 앞으로 가져오는 걸 막는다(activate가 무시됨) → 웹 앱마다 작은
//! 앱 껍데기(.app)를 만들어 `open`으로 연다. 이미 떠 있으면 시스템이 새로 띄우지 않고 앞으로 가져온다.

use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Launched {
    Started,
    /// 이미 떠 있어서 앞으로 가져왔다.
    Focused,
}

/// `home`: 이 웹 앱 전용 폴더(프로필, 맥 앱 껍데기). 앱 종류면 쓰지 않는다.
pub fn launch_registered(kind: &str, target: &str, home: &Path) -> std::io::Result<Launched> {
    if kind != "url" {
        return launch_app(target);
    }
    match chromium() {
        Some(browser) => launch_web(&browser, target, home),
        // 크롬 계열 브라우저가 없으면 기본 브라우저 탭으로 연다(이때는 중복 확인을 할 수 없다).
        None => open::that_detached(target).map(|()| Launched::Started),
    }
}

/// 웹 앱을 지울 때 그 전용 폴더(프로필·껍데기)도 지운다.
pub fn forget_web(home: &Path) -> std::io::Result<()> {
    match std::fs::remove_dir_all(home) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        other => other,
    }
}

fn launch_app(target: &str) -> std::io::Result<Launched> {
    let running = crate::running_pid(target);
    // 맥: open(LaunchServices)이 떠 있는 앱은 새로 띄우지 않고 앞으로 가져온다.
    #[cfg(not(windows))]
    {
        open::that_detached(target)?;
        Ok(if running.is_some() { Launched::Focused } else { Launched::Started })
    }
    #[cfg(windows)]
    {
        if let Some(pid) = running {
            focus(pid);
            return Ok(Launched::Focused);
        }
        open::that_detached(target).map(|()| Launched::Started)
    }
}

/// 설치된 크롬 계열 브라우저의 실행 파일. 앱 창(--app)과 전용 프로필(--user-data-dir)을 지원하는 것만.
fn chromium() -> Option<PathBuf> {
    candidates().into_iter().find(|p| p.is_file())
}

#[cfg(target_os = "macos")]
fn candidates() -> Vec<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    let apps = ["Google Chrome", "Microsoft Edge", "Brave Browser", "Chromium"];
    let mut out = Vec::new();
    for root in [Some(PathBuf::from("/Applications")), home.map(|h| h.join("Applications"))].into_iter().flatten() {
        for name in apps {
            out.push(root.join(format!("{name}.app/Contents/MacOS/{name}")));
        }
    }
    out
}

#[cfg(windows)]
fn candidates() -> Vec<PathBuf> {
    let rel = [r"Google\Chrome\Application\chrome.exe", r"Microsoft\Edge\Application\msedge.exe", r"BraveSoftware\Brave-Browser\Application\brave.exe"];
    let mut out = Vec::new();
    for var in ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"] {
        if let Some(root) = std::env::var_os(var).map(PathBuf::from) {
            out.extend(rel.iter().map(|r| root.join(r)));
        }
    }
    out
}

#[cfg(not(any(target_os = "macos", windows)))]
fn candidates() -> Vec<PathBuf> {
    Vec::new()
}

#[cfg_attr(not(any(target_os = "macos", windows)), allow(dead_code))]
fn browser_args(url: &str, profile: &Path) -> [String; 4] {
    [format!("--app={url}"), format!("--user-data-dir={}", profile.display()), "--no-first-run".into(), "--no-default-browser-check".into()]
}

/// 이 프로필을 쓰는 브라우저 본체 프로세스(렌더러 등 `--type=` 하위 프로세스는 뺀다).
pub(crate) fn web_pid(profile: &Path) -> Option<sysinfo::Pid> {
    use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
    let flag = format!("--user-data-dir={}", profile.display());
    let mut system = System::new();
    system.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing().with_cmd(UpdateKind::OnlyIfNotSet));
    system.processes().iter().find_map(|(pid, p)| {
        let args: Vec<String> = p.cmd().iter().map(|a| a.to_string_lossy().into_owned()).collect();
        (args.iter().any(|a| *a == flag) && !args.iter().any(|a| a.starts_with("--type="))).then_some(*pid)
    })
}

#[cfg(target_os = "macos")]
fn launch_web(browser: &Path, url: &str, home: &Path) -> std::io::Result<Launched> {
    let profile = home.join("profile");
    let shim = home.join("App.app");
    let id: String = home.file_name().map(|n| n.to_string_lossy().chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect()).unwrap_or_default();
    write_if_changed(&shim.join("Contents/Info.plist"), &info_plist(&format!("com.orvenic.deskshift.web.{id}")))?;
    let script = shim.join("Contents/MacOS/run");
    let args = browser_args(url, &profile).map(|a| sh_quote(&a)).join(" ");
    write_if_changed(&script, &format!("#!/bin/sh\nexec {} {args}\n", sh_quote(&browser.to_string_lossy())))?;
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755))?;
    }
    let was_running = web_pid(&profile).is_some();
    let status = std::process::Command::new("/usr/bin/open").arg(&shim).status()?;
    if !status.success() {
        return Err(std::io::Error::other(format!("open exited with {status}")));
    }
    Ok(if was_running { Launched::Focused } else { Launched::Started })
}

#[cfg(windows)]
fn launch_web(browser: &Path, url: &str, home: &Path) -> std::io::Result<Launched> {
    use std::os::windows::process::CommandExt;
    const DETACHED_PROCESS: u32 = 0x0000_0008;
    let profile = home.join("profile");
    if let Some(pid) = web_pid(&profile) {
        focus(pid);
        return Ok(Launched::Focused);
    }
    std::process::Command::new(browser).args(browser_args(url, &profile)).creation_flags(DETACHED_PROCESS).spawn()?;
    Ok(Launched::Started)
}

#[cfg(not(any(target_os = "macos", windows)))]
fn launch_web(_: &Path, url: &str, _: &Path) -> std::io::Result<Launched> {
    open::that_detached(url).map(|()| Launched::Started)
}

#[cfg(target_os = "macos")]
fn info_plist(bundle_id: &str) -> String {
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>{bundle_id}</string>
<key>CFBundleExecutable</key><string>run</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>
"#
    )
}

#[cfg(target_os = "macos")]
fn write_if_changed(path: &Path, content: &str) -> std::io::Result<()> {
    if std::fs::read_to_string(path).is_ok_and(|old| old == content) {
        return Ok(());
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(path, content)
}

/// 셸 스크립트에 넣을 값을 작은따옴표로 감싼다. 주소에 따옴표·$·백틱이 있어도 명령으로 풀리지 않는다.
#[cfg(any(target_os = "macos", test))]
fn sh_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
}

/// 그 프로세스의 보이는 최상위 창을 앞으로 가져온다. 백그라운드에서 부르면 윈도우가 막을 수 있어
/// 지금 앞에 있는 창의 입력 스레드에 잠깐 붙었다가 뗀다(널리 쓰이는 방법). 실패해도 실행 자체는 성공으로 본다.
#[cfg(windows)]
fn focus(pid: sysinfo::Pid) -> bool {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM};
    use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
    use windows::Win32::UI::WindowsAndMessaging::{
        BringWindowToTop, EnumWindows, GetForegroundWindow, GetWindow, GetWindowThreadProcessId, IsIconic, IsWindowVisible, SetForegroundWindow, ShowWindow, GW_OWNER, SW_RESTORE,
    };
    struct Find {
        pid: u32,
        hwnd: Option<HWND>,
    }
    unsafe extern "system" fn each(hwnd: HWND, lp: LPARAM) -> BOOL {
        let find = unsafe { &mut *(lp.0 as *mut Find) };
        let mut owner_pid = 0u32;
        unsafe { GetWindowThreadProcessId(hwnd, Some(&mut owner_pid)) };
        let top = unsafe { GetWindow(hwnd, GW_OWNER) }.map_or(true, |o| o.is_invalid());
        if owner_pid == find.pid && top && unsafe { IsWindowVisible(hwnd) }.as_bool() {
            find.hwnd = Some(hwnd);
            return BOOL(0);
        }
        BOOL(1)
    }
    let mut find = Find { pid: pid.as_u32(), hwnd: None };
    unsafe {
        let _ = EnumWindows(Some(each), LPARAM(&mut find as *mut Find as isize));
        let Some(hwnd) = find.hwnd else { return false };
        let fg_thread = GetWindowThreadProcessId(GetForegroundWindow(), None);
        let me = GetCurrentThreadId();
        let attached = fg_thread != 0 && fg_thread != me && AttachThreadInput(me, fg_thread, true).as_bool();
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        }
        let _ = BringWindowToTop(hwnd);
        let ok = SetForegroundWindow(hwnd).as_bool();
        if attached {
            let _ = AttachThreadInput(me, fg_thread, false);
        }
        ok
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shell_quoting_keeps_urls_inert() {
        assert_eq!(sh_quote("https://a.com/?q=1"), "'https://a.com/?q=1'");
        assert_eq!(sh_quote("https://a.com/'$(rm)`x`"), r"'https://a.com/'\''$(rm)`x`'");
    }

    #[test]
    fn missing_profile_is_not_running_and_forget_is_idempotent() {
        let dir = std::env::temp_dir().join(format!("ocu-web-{}", std::process::id()));
        assert!(web_pid(&dir.join("profile")).is_none());
        forget_web(&dir).unwrap();
        std::fs::create_dir_all(dir.join("profile")).unwrap();
        forget_web(&dir).unwrap();
        assert!(!dir.exists());
    }

    /// 실제 브라우저를 띄운다: `cargo test -- --ignored opens_web_app_once`
    /// 두 번 실행해도 브라우저 본체 프로세스는 하나이고, 두 번째는 앞으로 가져오기여야 한다.
    #[test]
    #[ignore]
    fn opens_web_app_once() {
        let home = std::env::temp_dir().join("ocu-web-e2e");
        let _ = forget_web(&home);
        assert_eq!(launch_registered("url", "https://example.com", &home).unwrap(), Launched::Started);
        std::thread::sleep(std::time::Duration::from_secs(4));
        let first = web_pid(&home.join("profile")).expect("browser running");
        assert_eq!(launch_registered("url", "https://example.com", &home).unwrap(), Launched::Focused);
        std::thread::sleep(std::time::Duration::from_secs(2));
        assert_eq!(web_pid(&home.join("profile")), Some(first));
        if let Some(p) = sysinfo::System::new_all().process(first) {
            p.kill();
        }
    }
}
