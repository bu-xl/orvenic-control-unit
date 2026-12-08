use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine as _;
use serde_json::{json, Value};

use crate::crypto::{accept, random32, Hello, Identity, Phone, Proof, Session};

#[derive(Debug, Clone, PartialEq)]
pub struct RpcError {
    pub code: &'static str,
    pub msg: String,
}

impl RpcError {
    pub fn new(code: &'static str, msg: impl Into<String>) -> Self {
        Self { code, msg: msg.into() }
    }
}

/// 폰이 데스크톱에 할 수 있는 요청 전부. 이 목록에 없는 요청은 받지 않는다.
/// 임의 명령·경로를 받는 항목이 없고, 앱 실행은 데스크톱에 등록된 id로만 한다.
#[derive(Debug, Clone, PartialEq)]
pub enum Call {
    StateGet,
    SetOutput { output_id: String },
    SetVolume { volume: u8 },
    SetMute { muted: bool },
    SetMicMute { muted: bool },
    AppLaunch { app_id: String },
    FavoritesPut(Value),
    EntitlementPut(Proof),
    CloudGrant { relay_url: String, token: String },
    HueProxy { bridge_id: String, method: String, path: String, body: Option<Value> },
    Unpair,
}

const HUE_RESOURCES: [&str; 7] = ["light", "grouped_light", "scene", "room", "zone", "device", "zigbee_connectivity"];

/// Bridge 대리 요청은 조명·그룹·장면 리소스 경로만 허용한다.
fn hue_path_ok(path: &str) -> bool {
    let Some(rest) = path.strip_prefix("/clip/v2/resource/") else {
        return false;
    };
    let (kind, id) = match rest.split_once('/') {
        Some((kind, id)) => (kind, Some(id)),
        None => (rest, None),
    };
    HUE_RESOURCES.contains(&kind) && id.is_none_or(|id| !id.is_empty() && id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f' | b'-')))
}

fn text(p: &Value, key: &str, max: usize) -> Option<String> {
    p.get(key)?.as_str().filter(|s| !s.is_empty() && s.len() <= max).map(str::to_owned)
}

fn parse_call(method: &str, p: &Value) -> Option<Call> {
    Some(match method {
        "state.get" => Call::StateGet,
        "audio.setOutput" => Call::SetOutput { output_id: text(p, "outputId", 400)? },
        "audio.setVolume" => {
            let volume = p.get("volume")?.as_f64().filter(|v| (0.0..=100.0).contains(v))?;
            Call::SetVolume { volume: volume.round() as u8 }
        }
        "audio.setMute" => Call::SetMute { muted: p.get("muted")?.as_bool()? },
        "mic.setMute" => Call::SetMicMute { muted: p.get("muted")?.as_bool()? },
        "app.launch" => Call::AppLaunch { app_id: text(p, "appId", 80)? },
        "favorites.put" => Call::FavoritesPut(p.as_object().map(|_| p.clone())?),
        "entitlement.put" => Call::EntitlementPut(serde_json::from_value(p.clone()).ok()?),
        "cloud.grant" => {
            let relay_url = text(p, "relayUrl", 300).filter(|u| u.starts_with("https://") || u.starts_with("wss://"))?;
            Call::CloudGrant { relay_url, token: text(p, "token", 4096)? }
        }
        "hue.proxy" => {
            let method = text(p, "method", 3).filter(|m| m == "GET" || m == "PUT")?;
            let path = text(p, "path", 200).filter(|path| hue_path_ok(path))?;
            Call::HueProxy { bridge_id: text(p, "bridgeId", 80)?, method, path, body: p.get("body").cloned() }
        }
        "unpair" => Call::Unpair,
        _ => return None,
    })
}

/// 핸드셰이크에 필요한 이 컴퓨터의 상태
pub struct Ctx<'a> {
    pub identity: &'a Identity,
    pub device_id: &'a str,
    /// 페어링된 폰 id → 저장된 공개키(hex)
    pub lookup_phone: &'a dyn Fn(&str) -> Option<String>,
    /// 지금 화면에 떠 있는 QR의 nonce. 없으면 새 페어링을 받지 않는다.
    pub pairing_nonce: Option<[u8; 32]>,
}

#[derive(Debug, PartialEq)]
pub enum Event {
    /// 상대에게 그대로 보낼 텍스트
    Send(String),
    /// 새 폰이 QR의 nonce를 알고 있음을 증명했다. 저장하고 QR을 닫는다.
    Paired(Phone),
    /// 첫 프레임이 열렸다. 이 시점부터 이 연결은 해당 폰의 것으로 본다.
    Authenticated(Phone),
    Request { id: String, call: Call, op: Option<String> },
    /// 데스크톱이 폰에 보낸 요청(BLE 중계)의 응답
    Response { id: String, result: Result<Value, RpcError> },
    Close,
}

struct Open {
    session: Session,
    phone: Phone,
    pairing: bool,
    authenticated: bool,
}

/// 연결 하나의 상태. 받은 텍스트를 넣으면 해야 할 일이 나온다.
#[derive(Default)]
pub struct Conn(Option<Open>);

impl Conn {
    pub fn new() -> Self {
        Self(None)
    }

    /// 인증이 끝난 연결의 폰
    pub fn phone(&self) -> Option<&Phone> {
        self.0.as_ref().filter(|o| o.authenticated).map(|o| &o.phone)
    }

    pub fn on_text(&mut self, text: &str, ctx: &Ctx) -> Vec<Event> {
        let Ok(frame) = serde_json::from_str::<Value>(text) else {
            return vec![Event::Close];
        };
        match frame.get("t").and_then(Value::as_str) {
            Some("hello") => self.on_hello(frame, ctx),
            Some("x") => match frame.get("d").and_then(Value::as_str).and_then(|d| B64.decode(d).ok()) {
                Some(sealed) => self.on_sealed(&sealed),
                None => vec![Event::Close],
            },
            _ => vec![Event::Close],
        }
    }

    fn on_hello(&mut self, frame: Value, ctx: &Ctx) -> Vec<Event> {
        self.0 = None;
        let fail = |code: &str| vec![Event::Send(json!({ "t": "error", "code": code }).to_string()), Event::Close];
        let Ok(hello) = serde_json::from_value::<Hello>(frame) else {
            return fail("malformed");
        };
        let known = (ctx.lookup_phone)(&hello.phone_id);
        match accept(ctx.identity, ctx.device_id, &hello, known.as_deref(), ctx.pairing_nonce, random32()) {
            Ok(accepted) => {
                self.0 = Some(Open { session: accepted.session, phone: accepted.phone, pairing: accepted.pairing, authenticated: false });
                vec![Event::Send(accepted.welcome.to_string())]
            }
            Err(err) => fail(err.code()),
        }
    }

    fn on_sealed(&mut self, sealed: &[u8]) -> Vec<Event> {
        let Some(open) = self.0.as_mut() else {
            return vec![Event::Close];
        };
        let Some(plain) = open.session.open(sealed) else {
            // 키가 다르거나(QR을 못 본 기기) 순서가 어긋난 프레임. 설명 없이 끊는다.
            self.0 = None;
            return vec![Event::Close];
        };
        let mut events = Vec::new();
        if !open.authenticated {
            open.authenticated = true;
            if open.pairing {
                events.push(Event::Paired(open.phone.clone()));
            }
            events.push(Event::Authenticated(open.phone.clone()));
        }
        let Ok(msg) = serde_json::from_slice::<Value>(&plain) else {
            return events;
        };
        let id = msg.get("id").and_then(Value::as_str).filter(|id| !id.is_empty() && id.len() <= 40).map(str::to_owned);
        match (msg.get("k").and_then(Value::as_str), id) {
            (Some("req"), Some(id)) => {
                let op = msg.get("op").and_then(Value::as_str).filter(|op| op.len() <= 200).map(str::to_owned);
                let call = msg.get("m").and_then(Value::as_str).and_then(|m| parse_call(m, msg.get("p").unwrap_or(&Value::Null)));
                match call {
                    Some(call) => events.push(Event::Request { id, call, op }),
                    None => events.extend(self.respond(&id, Err(RpcError::new("bad_request", "unknown method or invalid params"))).map(Event::Send)),
                }
            }
            (Some("res"), Some(id)) => {
                let result = if msg.get("ok").and_then(Value::as_bool) == Some(true) {
                    Ok(msg.get("r").cloned().unwrap_or(Value::Null))
                } else {
                    let code = msg.pointer("/e/code").and_then(Value::as_str).unwrap_or("internal");
                    Err(RpcError::new(known_code(code), msg.pointer("/e/msg").and_then(Value::as_str).unwrap_or(code)))
                };
                events.push(Event::Response { id, result });
            }
            _ => {}
        }
        events
    }

    fn seal(&mut self, msg: &Value) -> Option<String> {
        let open = self.0.as_mut().filter(|o| o.authenticated)?;
        let sealed = open.session.seal(msg.to_string().as_bytes());
        Some(json!({ "t": "x", "d": B64.encode(sealed) }).to_string())
    }

    pub fn respond(&mut self, id: &str, result: Result<Value, RpcError>) -> Option<String> {
        self.seal(&match result {
            Ok(r) => json!({ "k": "res", "id": id, "ok": true, "r": r }),
            Err(e) => json!({ "k": "res", "id": id, "ok": false, "e": { "code": e.code, "msg": e.msg } }),
        })
    }

    pub fn request(&mut self, id: &str, method: &str, params: Value) -> Option<String> {
        self.seal(&json!({ "k": "req", "id": id, "m": method, "p": params }))
    }

    pub fn event(&mut self, name: &str, data: Value) -> Option<String> {
        self.seal(&json!({ "k": "evt", "ev": name, "d": data }))
    }
}

/// 폰이 보낸 오류 코드를 정해진 목록 안의 값으로만 받아들인다.
fn known_code(code: &str) -> &'static str {
    const CODES: [&str; 8] = ["disconnected", "unsupported", "output_unavailable", "phone_required", "not_allowed", "timeout", "bad_request", "internal"];
    CODES.iter().copied().find(|c| *c == code).unwrap_or("internal")
}

#[cfg(test)]
pub(crate) fn hue_path_ok_for_test(path: &str) -> bool {
    hue_path_ok(path)
}
