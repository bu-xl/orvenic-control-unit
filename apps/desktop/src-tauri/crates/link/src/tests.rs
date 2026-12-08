use base64::engine::general_purpose::{STANDARD as B64, URL_SAFE_NO_PAD};
use base64::Engine as _;
use serde_json::{json, Value};
use x25519_dalek::{PublicKey, StaticSecret};

use crate::conn::hue_path_ok_for_test;
use crate::crypto::{accept, derive_keys, Hello};
use crate::*;

const DEVICE: &str = "pc-1";

fn hex32(v: &Value) -> [u8; 32] {
    hex::decode(v.as_str().unwrap()).unwrap().try_into().unwrap()
}

/// packages/protocol 테스트가 만든 벡터. 두 구현이 한 바이트라도 다르면 여기서 실패한다.
#[test]
fn matches_typescript_vector() {
    let v: Value = serde_json::from_str(include_str!("../../../../../../packages/protocol/fixtures/handshake-vector.json")).unwrap();
    let identity = Identity::from_secret(hex32(&v["serverIdSecret"]));
    let hello: Hello = serde_json::from_value(v["hello"].clone()).unwrap();
    let nonce = hex32(&v["nonce"]);

    let mut accepted = accept(&identity, DEVICE, &hello, None, Some(nonce), hex32(&v["serverEphSecret"])).unwrap();
    assert_eq!(accepted.welcome, v["welcome"]);
    assert!(accepted.pairing);
    assert_eq!(accepted.phone, Phone { id: "phone-1".into(), name: "테스트 폰".into(), pubkey: hello.id_pub.clone() });

    let frame0 = B64.decode(v["frame0"].as_str().unwrap()).unwrap();
    assert_eq!(accepted.session.open(&frame0).unwrap(), v["plaintext"].as_str().unwrap().as_bytes());
    assert!(accepted.session.open(&frame0).is_none(), "같은 프레임을 다시 보내면 열리지 않는다");

    // 컴퓨터 → 폰 방향도 벡터의 키로 열린다
    let mut phone_side = Session::new(&hex32(&v["c2s"]), &hex32(&v["s2c"]));
    assert_eq!(phone_side.open(&accepted.session.seal(b"pong")).unwrap(), b"pong");
}

/// 테스트용 폰. 실제 폰 앱은 packages/protocol의 connectAsPhone을 쓴다.
struct TestPhone {
    identity: Identity,
    eph: [u8; 32],
    session: Option<Session>,
}

impl TestPhone {
    fn new() -> Self {
        Self { identity: Identity::generate(), eph: random32(), session: None }
    }
    fn hello(&self, mode: &str, device_id: &str) -> String {
        let eph = PublicKey::from(&StaticSecret::from(self.eph)).to_bytes();
        let sig = self.identity.sign(&[b"OCU1/hello".as_slice(), &eph, device_id.as_bytes()].concat());
        json!({ "t": "hello", "v": 1, "mode": mode, "phoneId": "phone-a", "phoneName": "내 폰",
                "idPub": self.identity.public_hex(), "eph": hex::encode(eph), "sig": hex::encode(sig) })
        .to_string()
    }
    fn finish(&mut self, welcome: &str, server_pub: [u8; 32], psk: Option<[u8; 32]>) {
        let w: Value = serde_json::from_str(welcome).unwrap();
        let server_eph = hex32(&w["eph"]);
        let secret = StaticSecret::from(self.eph);
        let shared = secret.diffie_hellman(&PublicKey::from(server_eph)).to_bytes();
        let client_eph = PublicKey::from(&secret).to_bytes();
        let (c2s, s2c) = derive_keys(&shared, psk.as_ref(), &client_eph, &server_eph, &self.identity.public(), &server_pub);
        self.session = Some(Session::new(&c2s, &s2c));
    }
    fn frame(&mut self, msg: Value) -> String {
        let sealed = self.session.as_mut().unwrap().seal(msg.to_string().as_bytes());
        json!({ "t": "x", "d": B64.encode(sealed) }).to_string()
    }
    fn read(&mut self, wire: &str) -> Value {
        let frame: Value = serde_json::from_str(wire).unwrap();
        let sealed = B64.decode(frame["d"].as_str().unwrap()).unwrap();
        serde_json::from_slice(&self.session.as_mut().unwrap().open(&sealed).unwrap()).unwrap()
    }
}

fn sent(events: &[Event]) -> &str {
    events.iter().find_map(|e| if let Event::Send(text) = e { Some(text.as_str()) } else { None }).expect("a Send event")
}

struct Pc {
    identity: Identity,
    phones: Vec<Phone>,
    nonce: Option<[u8; 32]>,
}

impl Pc {
    fn feed(&self, conn: &mut Conn, text: &str) -> Vec<Event> {
        let lookup = |id: &str| self.phones.iter().find(|p| p.id == id).map(|p| p.pubkey.clone());
        conn.on_text(text, &Ctx { identity: &self.identity, device_id: DEVICE, lookup_phone: &lookup, pairing_nonce: self.nonce })
    }
}

fn paired() -> (Pc, Conn, TestPhone) {
    let nonce = random32();
    let mut pc = Pc { identity: Identity::generate(), phones: vec![], nonce: Some(nonce) };
    let (mut conn, mut phone) = (Conn::new(), TestPhone::new());
    let welcome = pc.feed(&mut conn, &phone.hello("pair", DEVICE));
    phone.finish(sent(&welcome), pc.identity.public(), Some(nonce));
    let first = phone.frame(json!({ "k": "req", "id": "1", "m": "state.get", "p": {} }));
    let events = pc.feed(&mut conn, &first);
    let Event::Paired(registered) = &events[0] else { panic!("expected Paired, got {events:?}") };
    pc.phones.push(registered.clone());
    pc.nonce = None;
    assert_eq!(events[2], Event::Request { id: "1".into(), call: Call::StateGet, op: None });
    (pc, conn, phone)
}

#[test]
fn pairing_registers_only_after_first_frame_decrypts() {
    let pc = Pc { identity: Identity::generate(), phones: vec![], nonce: Some(random32()) };
    let (mut conn, mut phone) = (Conn::new(), TestPhone::new());
    let welcome = pc.feed(&mut conn, &phone.hello("pair", DEVICE));
    assert!(conn.phone().is_none(), "welcome만으로는 인증되지 않는다");

    // QR을 보지 못한 기기: 서명은 맞지만 nonce를 몰라 키가 다르다
    phone.finish(sent(&welcome), pc.identity.public(), Some([9u8; 32]));
    let events = pc.feed(&mut conn, &phone.frame(json!({ "k": "req", "id": "1", "m": "state.get", "p": {} })));
    assert_eq!(events, vec![Event::Close]);
    assert!(conn.phone().is_none());

    let (_, conn, _) = paired();
    assert_eq!(conn.phone().unwrap().id, "phone-a");
}

#[test]
fn rejects_unknown_phones_closed_pairing_and_wrong_device() {
    let mut pc = Pc { identity: Identity::generate(), phones: vec![], nonce: None };
    let phone = TestPhone::new();
    let code = |events: Vec<Event>| serde_json::from_str::<Value>(sent(&events)).unwrap()["code"].as_str().unwrap().to_owned();

    assert_eq!(code(pc.feed(&mut Conn::new(), &phone.hello("pair", DEVICE))), "pairing_closed");
    assert_eq!(code(pc.feed(&mut Conn::new(), &phone.hello("resume", DEVICE))), "unknown_phone");
    // 다른 컴퓨터용으로 서명한 hello를 가져와 재사용
    pc.nonce = Some(random32());
    assert_eq!(code(pc.feed(&mut Conn::new(), &phone.hello("pair", "another-pc"))), "bad_signature");
    // 같은 id에 다른 키: 페어링된 폰을 사칭
    pc.phones.push(Phone { id: "phone-a".into(), name: "x".into(), pubkey: "00".repeat(32) });
    assert_eq!(code(pc.feed(&mut Conn::new(), &phone.hello("resume", DEVICE))), "unknown_phone");
    assert_eq!(pc.feed(&mut Conn::new(), "not json"), vec![Event::Close]);
    assert_eq!(pc.feed(&mut Conn::new(), r#"{"t":"x","d":"AAAA"}"#), vec![Event::Close], "핸드셰이크 전의 프레임");
}

#[test]
fn resume_and_two_way_messages() {
    let (pc, _, mut phone) = paired();
    phone.eph = random32();
    let mut conn = Conn::new();
    let welcome = pc.feed(&mut conn, &phone.hello("resume", DEVICE));
    phone.finish(sent(&welcome), pc.identity.public(), None);

    let events = pc.feed(&mut conn, &phone.frame(json!({ "k": "req", "id": "7", "m": "audio.setVolume", "p": { "volume": 30 }, "op": "run1:s1:1" })));
    assert_eq!(events[0], Event::Authenticated(pc.phones[0].clone()));
    assert_eq!(events[1], Event::Request { id: "7".into(), call: Call::SetVolume { volume: 30 }, op: Some("run1:s1:1".into()) });

    let reply = conn.respond("7", Ok(json!({}))).unwrap();
    assert_eq!(phone.read(&reply), json!({ "k": "res", "id": "7", "ok": true, "r": {} }));
    let failure = conn.respond("8", Err(RpcError::new("output_unavailable", "headset is off"))).unwrap();
    assert_eq!(phone.read(&failure)["e"], json!({ "code": "output_unavailable", "msg": "headset is off" }));

    // 컴퓨터 → 폰 (BLE 중계) 요청과 그 응답
    let ask = conn.request("d1", "light.set", json!({ "remoteId": "ble-1", "patch": { "on": true } })).unwrap();
    assert_eq!(phone.read(&ask)["m"], "light.set");
    let events = pc.feed(&mut conn, &phone.frame(json!({ "k": "res", "id": "d1", "ok": true, "r": { "verified": true } })));
    assert_eq!(events, vec![Event::Response { id: "d1".into(), result: Ok(json!({ "verified": true })) }]);
    let events = pc.feed(&mut conn, &phone.frame(json!({ "k": "res", "id": "d2", "ok": false, "e": { "code": "made_up", "msg": "x" } })));
    assert_eq!(events, vec![Event::Response { id: "d2".into(), result: Err(RpcError::new("internal", "x")) }]);
    assert_eq!(phone.read(&conn.event("state", json!({ "volume": 30 })).unwrap()), json!({ "k": "evt", "ev": "state", "d": { "volume": 30 } }));
}

#[test]
fn only_listed_requests_with_valid_params_get_through() {
    let (pc, mut conn, mut phone) = paired();
    let mut ask = |m: &str, p: Value| {
        let events = pc.feed(&mut conn, &phone.frame(json!({ "k": "req", "id": "9", "m": m, "p": p })));
        match events.into_iter().next().unwrap() {
            Event::Request { call, .. } => Ok(call),
            Event::Send(wire) => Err(phone.read(&wire)["e"]["code"].as_str().unwrap().to_owned()),
            other => panic!("{other:?}"),
        }
    };
    assert_eq!(ask("app.launch", json!({ "appId": "steam" })), Ok(Call::AppLaunch { app_id: "steam".into() }));
    assert_eq!(ask("mic.setMute", json!({ "muted": true })), Ok(Call::SetMicMute { muted: true }));
    assert_eq!(ask("unpair", json!({})), Ok(Call::Unpair));
    assert!(matches!(ask("cloud.grant", json!({ "relayUrl": "https://relay.example.com", "token": "t" })), Ok(Call::CloudGrant { .. })));
    assert!(matches!(ask("hue.proxy", json!({ "bridgeId": "b", "method": "PUT", "path": "/clip/v2/resource/light/0a-1f", "body": { "on": { "on": true } } })), Ok(Call::HueProxy { .. })));

    for (m, p) in [
        ("shell.exec", json!({ "cmd": "calc.exe" })),
        ("app.launch", json!({ "path": "C:\\Windows\\System32\\cmd.exe" })),
        ("app.launch", json!({ "appId": "" })),
        ("audio.setVolume", json!({ "volume": 101 })),
        ("audio.setVolume", json!({ "volume": "loud" })),
        ("audio.setMute", json!({})),
        ("cloud.grant", json!({ "relayUrl": "http://plain.example.com", "token": "t" })),
        ("hue.proxy", json!({ "bridgeId": "b", "method": "DELETE", "path": "/clip/v2/resource/light/1" })),
        ("hue.proxy", json!({ "bridgeId": "b", "method": "GET", "path": "/api/config" })),
        ("light.set", json!({ "remoteId": "x", "patch": { "on": true } })), // 폰이 받는 요청이지 보내는 요청이 아니다
    ] {
        assert_eq!(ask(m, p.clone()), Err("bad_request".to_owned()), "{m} {p}");
    }
}

#[test]
fn hue_proxy_paths_are_limited_to_light_resources() {
    for ok in ["/clip/v2/resource/light", "/clip/v2/resource/grouped_light/3f2a-91", "/clip/v2/resource/scene/abc-123", "/clip/v2/resource/zigbee_connectivity"] {
        assert!(hue_path_ok_for_test(ok), "{ok}");
    }
    for bad in ["/clip/v2/resource/bridge", "/clip/v2/resource/light/../bridge", "/clip/v2/resource/light/", "/clip/v2/resource/light/ABC", "/clip/v2/resource/light/1?x=1", "/api/0/config", "clip/v2/resource/light"] {
        assert!(!hue_path_ok_for_test(bad), "{bad}");
    }
}

#[test]
fn entitlement_proof_must_be_signed_by_that_phone_and_unexpired() {
    let phone = Identity::generate();
    let sign = |tier: &str, issued: i64, expires: i64| Proof {
        tier: tier.into(),
        phone_id: "phone-a".into(),
        issued_at: issued,
        expires_at: expires,
        sig: hex::encode(phone.sign(format!("OCU1/entitlement|{tier}|phone-a|{issued}|{expires}").as_bytes())),
    };
    let proof = sign("pro", 1000, 5000);
    assert!(verify_proof(&proof, &phone.public_hex(), 4999));
    assert!(!verify_proof(&proof, &phone.public_hex(), 5000), "만료");
    assert!(!verify_proof(&proof, &Identity::generate().public_hex(), 2000), "다른 폰의 키");
    assert!(!verify_proof(&Proof { tier: "cloud".into(), ..proof.clone() }, &phone.public_hex(), 2000), "등급을 바꿔치기");
    assert!(!verify_proof(&Proof { expires_at: 9000, ..proof }, &phone.public_hex(), 2000), "만료를 늘림");
    assert!(!verify_proof(&sign("admin", 1000, 5000), &phone.public_hex(), 2000), "없는 등급");
}

#[test]
fn qr_text_decodes_to_the_fields_the_phone_expects() {
    let text = encode_qr(&QrPayload {
        v: 1,
        id: "pc-1".into(),
        name: "작업실 PC".into(),
        platform: "windows",
        ips: vec!["192.168.0.10".into()],
        port: 47821,
        nonce: "05".repeat(32),
        public: "ab".repeat(32),
        exp: 1_700_000_060_000,
    });
    let b64 = text.strip_prefix("orvenic://pair?d=").unwrap();
    assert!(!b64.contains(['+', '/', '=']));
    let decoded: Value = serde_json::from_slice(&URL_SAFE_NO_PAD.decode(b64).unwrap()).unwrap();
    assert_eq!(
        decoded,
        json!({ "v": 1, "id": "pc-1", "name": "작업실 PC", "platform": "windows", "ips": ["192.168.0.10"], "port": 47821,
                "nonce": "05".repeat(32), "pub": "ab".repeat(32), "exp": 1_700_000_060_000i64 })
    );
}
