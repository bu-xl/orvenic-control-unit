//! OCU1: 폰과 데스크톱 사이의 암호화 세션.
//! 입출력이 없는 순수 로직이라 소켓 없이 테스트한다. 실제 소켓은 앱 크레이트의 server.rs가 붙인다.

mod conn;
mod crypto;

pub use conn::{Call, Conn, Ctx, Event, RpcError};
pub use crypto::{encode_qr, random32, verify_proof, HandshakeError, Identity, Phone, Proof, QrPayload, Session};

#[cfg(test)]
mod tests;
