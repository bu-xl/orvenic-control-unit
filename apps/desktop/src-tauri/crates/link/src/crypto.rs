use base64::Engine as _;
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{ChaCha20Poly1305, Key, Nonce};
use ed25519_dalek::{Signature, Signer, SigningKey, Verifier, VerifyingKey};
use hkdf::Hkdf;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use x25519_dalek::{PublicKey, StaticSecret};

const AAD: &[u8] = b"OCU1";

pub fn random32() -> [u8; 32] {
    let mut bytes = [0u8; 32];
    // OS 난수원이 없으면 안전한 키를 만들 수 없으므로 계속 진행하지 않는다.
    getrandom::getrandom(&mut bytes).expect("OS random source unavailable");
    bytes
}

fn hex32(text: &str) -> Option<[u8; 32]> {
    hex::decode(text).ok()?.try_into().ok()
}

/// 이 컴퓨터의 Ed25519 식별키. 비밀 값은 OS 키체인에만 둔다.
pub struct Identity(SigningKey);

impl Identity {
    pub fn generate() -> Self {
        Self::from_secret(random32())
    }
    pub fn from_secret(secret: [u8; 32]) -> Self {
        Self(SigningKey::from_bytes(&secret))
    }
    pub fn secret(&self) -> [u8; 32] {
        self.0.to_bytes()
    }
    pub fn public(&self) -> [u8; 32] {
        self.0.verifying_key().to_bytes()
    }
    pub fn public_hex(&self) -> String {
        hex::encode(self.public())
    }
    pub(crate) fn sign(&self, msg: &[u8]) -> [u8; 64] {
        self.0.sign(msg).to_bytes()
    }
}

fn verify(sig: &[u8], msg: &[u8], public: &[u8; 32]) -> bool {
    let (Ok(key), Ok(sig)) = (VerifyingKey::from_bytes(public), Signature::from_slice(sig)) else {
        return false;
    };
    key.verify(msg, &sig).is_ok()
}

/// 양방향 암호화 채널. 보낸 순서대로 받아야 열린다(재전송·순서 바꾸기 거부).
pub struct Session {
    send: ChaCha20Poly1305,
    recv: ChaCha20Poly1305,
    sent: u64,
    received: u64,
}

impl Session {
    pub(crate) fn new(send: &[u8; 32], recv: &[u8; 32]) -> Self {
        Self {
            send: ChaCha20Poly1305::new(Key::from_slice(send)),
            recv: ChaCha20Poly1305::new(Key::from_slice(recv)),
            sent: 0,
            received: 0,
        }
    }

    fn nonce(counter: u64) -> Nonce {
        let mut n = [0u8; 12];
        n[4..].copy_from_slice(&counter.to_be_bytes());
        Nonce::from(n)
    }

    pub fn seal(&mut self, plain: &[u8]) -> Vec<u8> {
        let sealed = self
            .send
            .encrypt(&Self::nonce(self.sent), Payload { msg: plain, aad: AAD })
            .expect("chacha20poly1305 encryption cannot fail for in-memory buffers");
        self.sent += 1;
        sealed
    }

    pub fn open(&mut self, sealed: &[u8]) -> Option<Vec<u8>> {
        let plain = self.recv.decrypt(&Self::nonce(self.received), Payload { msg: sealed, aad: AAD }).ok()?;
        self.received += 1;
        Some(plain)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HandshakeError {
    BadSignature,
    UnknownPhone,
    PairingClosed,
    Malformed,
}

impl HandshakeError {
    pub fn code(self) -> &'static str {
        match self {
            Self::BadSignature => "bad_signature",
            Self::UnknownPhone => "unknown_phone",
            Self::PairingClosed => "pairing_closed",
            Self::Malformed => "malformed",
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Hello {
    pub v: u8,
    pub mode: String,
    pub phone_id: String,
    pub phone_name: String,
    pub id_pub: String,
    pub eph: String,
    pub sig: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Phone {
    pub id: String,
    pub name: String,
    pub pubkey: String,
}

pub(crate) struct Accepted {
    /// 폰에 그대로 보낼 `welcome` JSON
    pub welcome: serde_json::Value,
    pub session: Session,
    pub phone: Phone,
    /// true면 QR로 새로 페어링 중. 첫 프레임이 열릴 때까지 등록하지 않는다.
    pub pairing: bool,
}

pub(crate) fn derive_keys(
    // 폰 → 컴퓨터(c2s), 컴퓨터 → 폰(s2c) 키를 차례로 돌려준다.
    shared: &[u8; 32],
    psk: Option<&[u8; 32]>,
    client_eph: &[u8; 32],
    server_eph: &[u8; 32],
    client_id: &[u8; 32],
    server_id: &[u8; 32],
) -> ([u8; 32], [u8; 32]) {
    let salt = Sha256::new().chain_update(client_eph).chain_update(server_eph).chain_update(client_id).chain_update(server_id).finalize();
    let mut ikm = [0u8; 64];
    ikm[..32].copy_from_slice(shared);
    if let Some(psk) = psk {
        ikm[32..].copy_from_slice(psk);
    }
    let mut okm = [0u8; 64];
    Hkdf::<Sha256>::new(Some(&salt), &ikm).expand(b"OCU1/session", &mut okm).expect("64 bytes is a valid HKDF-SHA256 length");
    let (c2s, s2c) = okm.split_at(32);
    (c2s.try_into().expect("32"), s2c.try_into().expect("32"))
}

/// 폰의 `hello`를 검증하고 세션을 만든다.
/// - resume: 이미 페어링된 폰이고 저장된 공개키와 같아야 한다.
/// - pair: 지금 화면에 떠 있는 QR의 nonce가 있어야 하고, 그 값이 세션 키에 섞인다.
///   QR을 보지 못한 기기는 서명이 맞아도 첫 프레임을 만들 수 없다.
pub(crate) fn accept(
    identity: &Identity,
    device_id: &str,
    hello: &Hello,
    known_pubkey: Option<&str>,
    pairing_nonce: Option<[u8; 32]>,
    eph_secret: [u8; 32],
) -> Result<Accepted, HandshakeError> {
    let (Some(client_eph), Some(client_id), Ok(sig)) = (hex32(&hello.eph), hex32(&hello.id_pub), hex::decode(&hello.sig)) else {
        return Err(HandshakeError::Malformed);
    };
    let name_len = hello.phone_name.chars().count();
    if hello.v != 1 || hello.phone_id.is_empty() || hello.phone_id.len() > 80 || name_len == 0 || name_len > 60 {
        return Err(HandshakeError::Malformed);
    }
    let transcript = [b"OCU1/hello".as_slice(), &client_eph, device_id.as_bytes()].concat();
    if !verify(&sig, &transcript, &client_id) {
        return Err(HandshakeError::BadSignature);
    }
    let psk = match hello.mode.as_str() {
        "resume" => {
            if known_pubkey != Some(hello.id_pub.as_str()) {
                return Err(HandshakeError::UnknownPhone);
            }
            None
        }
        "pair" => Some(pairing_nonce.ok_or(HandshakeError::PairingClosed)?),
        _ => return Err(HandshakeError::Malformed),
    };

    let secret = StaticSecret::from(eph_secret);
    let server_eph = PublicKey::from(&secret).to_bytes();
    let shared = secret.diffie_hellman(&PublicKey::from(client_eph)).to_bytes();
    let (c2s, s2c) = derive_keys(&shared, psk.as_ref(), &client_eph, &server_eph, &client_id, &identity.public());
    let welcome_sig = identity.sign(&[b"OCU1/welcome".as_slice(), &server_eph, &client_eph].concat());
    Ok(Accepted {
        welcome: serde_json::json!({
            "t": "welcome",
            "deviceId": device_id,
            "eph": hex::encode(server_eph),
            "sig": hex::encode(welcome_sig),
        }),
        // 서버는 s2c로 보내고 c2s로 받는다.
        session: Session::new(&s2c, &c2s),
        phone: Phone { id: hello.phone_id.clone(), name: hello.phone_name.clone(), pubkey: hello.id_pub.clone() },
        pairing: psk.is_some(),
    })
}

/// 폰이 자기 식별키로 서명한 요금제 증명
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Proof {
    pub tier: String,
    pub phone_id: String,
    pub issued_at: i64,
    pub expires_at: i64,
    pub sig: String,
}

/// 서명이 그 폰의 것이고 만료 전일 때만 true
pub fn verify_proof(proof: &Proof, phone_pubkey: &str, now_ms: i64) -> bool {
    if now_ms >= proof.expires_at || !matches!(proof.tier.as_str(), "free" | "pro" | "cloud") {
        return false;
    }
    let (Some(public), Ok(sig)) = (hex32(phone_pubkey), hex::decode(&proof.sig)) else {
        return false;
    };
    let msg = format!("OCU1/entitlement|{}|{}|{}|{}", proof.tier, proof.phone_id, proof.issued_at, proof.expires_at);
    verify(&sig, msg.as_bytes(), &public)
}

#[derive(Serialize)]
pub struct QrPayload {
    pub v: u8,
    pub id: String,
    pub name: String,
    pub platform: &'static str,
    pub ips: Vec<String>,
    pub port: u16,
    pub nonce: String,
    #[serde(rename = "pub")]
    pub public: String,
    pub exp: i64,
}

pub fn encode_qr(payload: &QrPayload) -> String {
    let json = serde_json::to_vec(payload).expect("QrPayload is plain data");
    format!("orvenic://pair?d={}", base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(json))
}
