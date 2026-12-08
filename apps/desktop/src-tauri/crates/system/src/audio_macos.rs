//! macOS Core Audio (HAL). 바인딩 생성기 없이 필요한 C 함수 몇 개만 직접 선언해 쓴다.

use std::ffi::{c_char, c_void, CStr};
use std::{mem, ptr};

use crate::{AudioError, AudioState, Output};

pub const SOUND_SETTINGS: &str = "x-apple.systempreferences:com.apple.Sound-Settings.extension";

const fn fourcc(code: &[u8; 4]) -> u32 {
    u32::from_be_bytes(*code)
}

// AudioHardware.h의 공개 상수
const SYSTEM: u32 = 1;
const GLOBAL: u32 = fourcc(b"glob");
const OUTPUT: u32 = fourcc(b"outp");
const INPUT: u32 = fourcc(b"inpt");
const DEVICES: u32 = fourcc(b"dev#");
const DEFAULT_OUTPUT: u32 = fourcc(b"dOut");
const DEFAULT_SYSTEM_OUTPUT: u32 = fourcc(b"sOut");
const DEFAULT_INPUT: u32 = fourcc(b"dIn ");
const DEVICE_UID: u32 = fourcc(b"uid ");
const NAME: u32 = fourcc(b"lnam");
const STREAMS: u32 = fourcc(b"stm#");
const TRANSPORT: u32 = fourcc(b"tran");
const MUTE: u32 = fourcc(b"mute");
const VOLUME_SCALAR: u32 = fourcc(b"volm");
/// 장치 전체 음량(채널 묶음). 대부분의 출력 장치가 지원한다.
const VIRTUAL_MAIN_VOLUME: u32 = fourcc(b"vmvc");
const UTF8: u32 = 0x0800_0100;

#[repr(C)]
struct Address {
    selector: u32,
    scope: u32,
    element: u32,
}

#[link(name = "CoreAudio", kind = "framework")]
extern "C" {
    fn AudioObjectHasProperty(id: u32, address: *const Address) -> u8;
    fn AudioObjectIsPropertySettable(id: u32, address: *const Address, settable: *mut u8) -> i32;
    fn AudioObjectGetPropertyDataSize(id: u32, address: *const Address, qualifier_size: u32, qualifier: *const c_void, size: *mut u32) -> i32;
    fn AudioObjectGetPropertyData(id: u32, address: *const Address, qualifier_size: u32, qualifier: *const c_void, size: *mut u32, data: *mut c_void) -> i32;
    fn AudioObjectSetPropertyData(id: u32, address: *const Address, qualifier_size: u32, qualifier: *const c_void, size: u32, data: *const c_void) -> i32;
}

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFStringGetLength(string: *const c_void) -> isize;
    fn CFStringGetMaximumSizeForEncoding(length: isize, encoding: u32) -> isize;
    fn CFStringGetCString(string: *const c_void, buffer: *mut c_char, size: isize, encoding: u32) -> u8;
    fn CFRelease(object: *const c_void);
}

fn has(id: u32, selector: u32, scope: u32, element: u32) -> bool {
    unsafe { AudioObjectHasProperty(id, &Address { selector, scope, element }) != 0 }
}

fn get<T: Copy>(id: u32, selector: u32, scope: u32, element: u32) -> Option<T> {
    let mut size = mem::size_of::<T>() as u32;
    let mut value = mem::MaybeUninit::<T>::uninit();
    // SAFETY: 버퍼 크기를 함께 넘기고, 성공했고 크기가 T와 같을 때만 값을 읽는다.
    let status = unsafe { AudioObjectGetPropertyData(id, &Address { selector, scope, element }, 0, ptr::null(), &mut size, value.as_mut_ptr().cast()) };
    (status == 0 && size as usize == mem::size_of::<T>()).then(|| unsafe { value.assume_init() })
}

fn set<T>(id: u32, selector: u32, scope: u32, element: u32, value: &T) -> Result<(), AudioError> {
    let address = Address { selector, scope, element };
    let mut settable = 0u8;
    // SAFETY: address와 value는 호출 동안 살아 있고 크기를 정확히 넘긴다.
    unsafe {
        if AudioObjectHasProperty(id, &address) == 0 || AudioObjectIsPropertySettable(id, &address, &mut settable) != 0 || settable == 0 {
            return Err(AudioError::Unsupported);
        }
        match AudioObjectSetPropertyData(id, &address, 0, ptr::null(), mem::size_of::<T>() as u32, (value as *const T).cast()) {
            0 => Ok(()),
            status => Err(AudioError::Os(format!("CoreAudio error {status}"))),
        }
    }
}

fn string(id: u32, selector: u32) -> Option<String> {
    let cf: *const c_void = get(id, selector, GLOBAL, 0)?;
    if cf.is_null() {
        return None;
    }
    // SAFETY: cf는 방금 받은 CFString이고(+1 소유), 읽은 뒤 한 번만 해제한다.
    unsafe {
        let capacity = CFStringGetMaximumSizeForEncoding(CFStringGetLength(cf), UTF8) + 1;
        let mut buffer = vec![0 as c_char; capacity as usize];
        let ok = CFStringGetCString(cf, buffer.as_mut_ptr(), capacity, UTF8) != 0;
        CFRelease(cf);
        ok.then(|| CStr::from_ptr(buffer.as_ptr()).to_string_lossy().into_owned())
    }
}

fn devices() -> Vec<u32> {
    let address = Address { selector: DEVICES, scope: GLOBAL, element: 0 };
    let mut size = 0u32;
    // SAFETY: 먼저 크기를 묻고 그 크기만큼의 버퍼에 받는다. 그 사이 장치가 늘면 호출이 실패해 빈 목록이 된다.
    unsafe {
        if AudioObjectGetPropertyDataSize(SYSTEM, &address, 0, ptr::null(), &mut size) != 0 {
            return Vec::new();
        }
        let mut ids = vec![0u32; size as usize / mem::size_of::<u32>()];
        if AudioObjectGetPropertyData(SYSTEM, &address, 0, ptr::null(), &mut size, ids.as_mut_ptr().cast()) != 0 {
            return Vec::new();
        }
        ids.truncate(size as usize / mem::size_of::<u32>());
        ids
    }
}

fn has_output_streams(id: u32) -> bool {
    let mut size = 0u32;
    let address = Address { selector: STREAMS, scope: OUTPUT, element: 0 };
    unsafe { AudioObjectGetPropertyDataSize(id, &address, 0, ptr::null(), &mut size) == 0 && size > 0 }
}

fn kind(id: u32, name: &str) -> &'static str {
    let transport: u32 = get(id, TRANSPORT, GLOBAL, 0).unwrap_or(0);
    let name = name.to_lowercase();
    let worn = ["headphone", "headset", "airpods", "buds", "헤드폰", "헤드셋", "이어폰"].iter().any(|w| name.contains(w));
    if transport == fourcc(b"hdmi") || transport == fourcc(b"dprt") {
        "hdmi"
    } else if worn || transport == fourcc(b"blue") || transport == fourcc(b"blea") {
        "headset"
    } else if transport == fourcc(b"bltn") {
        "speaker"
    } else {
        "other"
    }
}

fn default_device(selector: u32) -> Option<u32> {
    get::<u32>(SYSTEM, selector, GLOBAL, 0).filter(|id| *id != 0)
}

fn volume(id: u32) -> Option<f32> {
    if let Some(v) = get::<f32>(id, VIRTUAL_MAIN_VOLUME, OUTPUT, 0) {
        return Some(v);
    }
    let channels: Vec<f32> = [0u32, 1, 2].iter().filter_map(|ch| get::<f32>(id, VOLUME_SCALAR, OUTPUT, *ch)).collect();
    (!channels.is_empty()).then(|| channels.iter().sum::<f32>() / channels.len() as f32)
}

pub fn state() -> Result<AudioState, AudioError> {
    let outputs: Vec<(u32, Output)> = devices()
        .into_iter()
        .filter(|id| has_output_streams(*id))
        .filter_map(|id| {
            let name = string(id, NAME)?;
            Some((id, Output { id: string(id, DEVICE_UID)?, kind: kind(id, &name), name, connected: true }))
        })
        .collect();
    let current = default_device(DEFAULT_OUTPUT).ok_or(AudioError::Unavailable)?;
    let mic = default_device(DEFAULT_INPUT);
    Ok(AudioState {
        default_output_id: outputs.iter().find(|(id, _)| *id == current).map(|(_, o)| o.id.clone()),
        outputs: outputs.into_iter().map(|(_, o)| o).collect(),
        volume: volume(current).map_or(0, |v| (v.clamp(0.0, 1.0) * 100.0).round() as u8),
        muted: get::<u32>(current, MUTE, OUTPUT, 0).is_some_and(|m| m != 0),
        mic_muted: mic.map(|id| get::<u32>(id, MUTE, INPUT, 0).is_some_and(|m| m != 0)),
        can_switch_output: true,
    })
}

pub fn set_output(uid: &str) -> Result<(), AudioError> {
    let id = devices()
        .into_iter()
        .find(|id| has_output_streams(*id) && string(*id, DEVICE_UID).as_deref() == Some(uid))
        .ok_or(AudioError::Unavailable)?;
    set(SYSTEM, DEFAULT_OUTPUT, GLOBAL, 0, &id)?;
    // 알림음도 같은 장치로. 이 장치가 알림음 출력을 지원하지 않으면 그대로 둔다.
    let _ = set(SYSTEM, DEFAULT_SYSTEM_OUTPUT, GLOBAL, 0, &id);
    Ok(())
}

pub fn set_volume(percent: u8) -> Result<(), AudioError> {
    let id = default_device(DEFAULT_OUTPUT).ok_or(AudioError::Unavailable)?;
    let value = f32::from(percent) / 100.0;
    match set(id, VIRTUAL_MAIN_VOLUME, OUTPUT, 0, &value) {
        Err(AudioError::Unsupported) => {}
        result => return result,
    }
    let channels: Vec<u32> = [0u32, 1, 2].into_iter().filter(|ch| has(id, VOLUME_SCALAR, OUTPUT, *ch)).collect();
    if channels.is_empty() {
        return Err(AudioError::Unsupported);
    }
    channels.into_iter().try_for_each(|ch| set(id, VOLUME_SCALAR, OUTPUT, ch, &value))
}

pub fn set_mute(muted: bool) -> Result<(), AudioError> {
    let id = default_device(DEFAULT_OUTPUT).ok_or(AudioError::Unavailable)?;
    set(id, MUTE, OUTPUT, 0, &u32::from(muted))
}

pub fn set_mic_mute(muted: bool) -> Result<(), AudioError> {
    let id = default_device(DEFAULT_INPUT).ok_or(AudioError::Unavailable)?;
    set(id, MUTE, INPUT, 0, &u32::from(muted))
}
