//! Windows Core Audio (MMDevice + EndpointVolume).
//! 기본 출력 전환에는 공개 API가 없어 IPolicyConfig(문서화되지 않은 COM 인터페이스)를 쓴다.
//! 이 인터페이스를 만들 수 없는 PC에서는 can_switch_output=false로 알리고 `PC 소리 설정 열기`로 안내한다.

use std::cell::Cell;

use com_policy_config::{IPolicyConfig, PolicyConfigClient};
use windows::core::{GUID, HSTRING, PCWSTR, PWSTR};
use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
use windows::Win32::Media::Audio::{
    eCapture, eCommunications, eConsole, eMultimedia, eRender, EDataFlow, IMMDevice, IMMDeviceEnumerator, MMDeviceEnumerator, DEVICE_STATE, DEVICE_STATE_ACTIVE,
    DEVICE_STATE_UNPLUGGED,
};
use windows::Win32::System::Com::StructuredStorage::PropVariantClear;
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_MULTITHREADED, STGM_READ};

use crate::{AudioError, AudioState, Output};

pub const SOUND_SETTINGS: &str = "ms-settings:sound";

impl From<windows::core::Error> for AudioError {
    fn from(err: windows::core::Error) -> Self {
        AudioError::Os(format!("{:#010x} {}", err.code().0, err.message()))
    }
}

thread_local! {
    static COM_READY: Cell<bool> = const { Cell::new(false) };
}

/// 이 스레드에서 COM을 한 번 초기화한다. 이미 다른 방식으로 초기화된 스레드면 그 상태를 그대로 쓴다.
fn com() {
    COM_READY.with(|ready| {
        if !ready.get() {
            // SAFETY: 스레드당 한 번 호출하고 프로세스가 끝날 때까지 유지한다.
            let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
            ready.set(true);
        }
    });
}

fn enumerator() -> Result<IMMDeviceEnumerator, AudioError> {
    com();
    Ok(unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)? })
}

fn take_string(text: PWSTR) -> String {
    if text.is_null() {
        return String::new();
    }
    // SAFETY: COM이 할당해 넘겨준 문자열이고, 읽은 뒤 한 번만 해제한다.
    unsafe {
        let owned = text.to_string().unwrap_or_default();
        CoTaskMemFree(Some(text.0 as *const _));
        owned
    }
}

fn device_id(device: &IMMDevice) -> Result<String, AudioError> {
    Ok(take_string(unsafe { device.GetId()? }))
}

/// (표시 이름, 폼 팩터)
fn describe(device: &IMMDevice) -> (String, u32) {
    // PKEY_AudioEndpoint_FormFactor {1DA5D803-D492-4EDD-8C23-E0C0FFEE7F0E}, 0
    let mut form_factor_key = PKEY_Device_FriendlyName;
    form_factor_key.fmtid = GUID::from_u128(0x1da5d803_d492_4edd_8c23_e0c0ffee7f0e);
    form_factor_key.pid = 0;
    // SAFETY: 속성 저장소가 돌려준 PROPVARIANT에서 문서에 정해진 형식(VT_LPWSTR, VT_UI4)의 필드만 읽고 해제한다.
    unsafe {
        let Ok(store) = device.OpenPropertyStore(STGM_READ) else {
            return (String::new(), 10);
        };
        let name = store.GetValue(&PKEY_Device_FriendlyName).map_or_else(
            |_| String::new(),
            |mut value| {
                let text = value.Anonymous.Anonymous.Anonymous.pwszVal;
                let name = if text.is_null() { String::new() } else { text.to_string().unwrap_or_default() };
                let _ = PropVariantClear(&mut value);
                name
            },
        );
        let form_factor = store.GetValue(&form_factor_key).map_or(10, |mut value| {
            let factor = value.Anonymous.Anonymous.Anonymous.uintVal;
            let _ = PropVariantClear(&mut value);
            factor
        });
        (name, form_factor)
    }
}

fn kind(form_factor: u32, name: &str) -> &'static str {
    let name = name.to_lowercase();
    // EndpointFormFactor: Speakers=1, Headphones=3, Headset=5, SPDIF=8, DigitalAudioDisplayDevice=9
    match form_factor {
        3 | 5 => "headset",
        9 => "hdmi",
        _ if ["headphone", "headset", "헤드폰", "헤드셋", "이어폰"].iter().any(|w| name.contains(w)) => "headset",
        1 => "speaker",
        _ => "other",
    }
}

fn default_endpoint(flow: EDataFlow) -> Result<Option<IMMDevice>, AudioError> {
    // 장치가 하나도 없으면 E_NOTFOUND가 온다. 오류가 아니라 "없음"으로 다룬다.
    Ok(unsafe { enumerator()?.GetDefaultAudioEndpoint(flow, eConsole) }.ok())
}

fn endpoint_volume(device: &IMMDevice) -> Result<IAudioEndpointVolume, AudioError> {
    Ok(unsafe { device.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None)? })
}

fn policy_config() -> Option<IPolicyConfig> {
    com();
    unsafe { CoCreateInstance(&PolicyConfigClient, None, CLSCTX_ALL) }.ok()
}

pub fn state() -> Result<AudioState, AudioError> {
    let enumerator = enumerator()?;
    let mut outputs = Vec::new();
    // SAFETY: 열거자가 돌려준 COM 객체만 사용한다.
    unsafe {
        let collection = enumerator.EnumAudioEndpoints(eRender, DEVICE_STATE(DEVICE_STATE_ACTIVE.0 | DEVICE_STATE_UNPLUGGED.0))?;
        for index in 0..collection.GetCount()? {
            let device = collection.Item(index)?;
            let (name, form_factor) = describe(&device);
            outputs.push(Output { id: device_id(&device)?, kind: kind(form_factor, &name), name, connected: device.GetState()? == DEVICE_STATE_ACTIVE });
        }
    }
    let current = default_endpoint(eRender)?.ok_or(AudioError::Unavailable)?;
    let volume = endpoint_volume(&current)?;
    let mic = match default_endpoint(eCapture)? {
        Some(device) => Some(unsafe { endpoint_volume(&device)?.GetMute()? }.as_bool()),
        None => None,
    };
    Ok(AudioState {
        outputs,
        default_output_id: Some(device_id(&current)?),
        volume: (unsafe { volume.GetMasterVolumeLevelScalar()? }.clamp(0.0, 1.0) * 100.0).round() as u8,
        muted: unsafe { volume.GetMute()? }.as_bool(),
        mic_muted: mic,
        can_switch_output: policy_config().is_some(),
    })
}

pub fn set_output(id: &str) -> Result<(), AudioError> {
    let wide = HSTRING::from(id);
    // 모르는 id이거나 뽑혀 있는 장치
    let device = unsafe { enumerator()?.GetDevice(&wide) }.map_err(|_| AudioError::Unavailable)?;
    if unsafe { device.GetState()? } != DEVICE_STATE_ACTIVE {
        return Err(AudioError::Unavailable);
    }
    let policy = policy_config().ok_or(AudioError::Unsupported)?;
    for role in [eConsole, eMultimedia, eCommunications] {
        // SAFETY: wide는 이 호출 동안 살아 있는 널 종료 문자열이다.
        unsafe { policy.SetDefaultEndpoint(PCWSTR(wide.as_ptr()), role)? };
    }
    Ok(())
}

pub fn set_volume(percent: u8) -> Result<(), AudioError> {
    let device = default_endpoint(eRender)?.ok_or(AudioError::Unavailable)?;
    Ok(unsafe { endpoint_volume(&device)?.SetMasterVolumeLevelScalar(f32::from(percent) / 100.0, std::ptr::null())? })
}

pub fn set_mute(muted: bool) -> Result<(), AudioError> {
    let device = default_endpoint(eRender)?.ok_or(AudioError::Unavailable)?;
    Ok(unsafe { endpoint_volume(&device)?.SetMute(muted, std::ptr::null())? })
}

pub fn set_mic_mute(muted: bool) -> Result<(), AudioError> {
    let device = default_endpoint(eCapture)?.ok_or(AudioError::Unavailable)?;
    Ok(unsafe { endpoint_volume(&device)?.SetMute(muted, std::ptr::null())? })
}
