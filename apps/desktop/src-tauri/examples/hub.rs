//! 창 없이 허브만 띄운다. `apps/desktop/test/e2e.test.ts`가 폰 앱이 쓰는 실제 클라이언트 코드
//! (packages/protocol)로 접속해, 두 언어의 구현이 끝까지 맞물리는지 검증한다.
//! 저장소는 메모리에만 두고 OS 키체인은 건드리지 않는다.

use std::collections::HashMap;
use std::sync::Mutex;

use control_unit::hub::{Hub, Secrets};
use control_unit::store::{AppEntry, Store};
use ocu_link::Identity;
use serde_json::json;
use tokio::io::AsyncReadExt;

#[derive(Default)]
struct Memory(Mutex<HashMap<String, String>>);

impl Secrets for Memory {
    fn get(&self, name: &str) -> Result<Option<String>, String> {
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

#[tokio::main]
async fn main() {
    let store = Store::in_memory().expect("store");
    // 목록에만 쓰고 실행하지는 않는다.
    store.app_put(&AppEntry { id: "listed-app".into(), name: "Listed App".into(), kind: "url".into(), target: "https://example.com".into() }).expect("app");
    let emit = Box::new(|event: &str, payload: serde_json::Value| println!("EVENT {}", json!({ "event": event, "payload": payload })));
    let hub = Hub::new("e2e-desktop".into(), "E2E Desktop".into(), Identity::generate(), store, Box::new(Memory::default()), std::env::temp_dir().join("ocu-e2e-webapps"), emit).expect("hub");
    let listener = hub.bind(0).await.expect("bind");
    tokio::spawn(hub.clone().serve(listener));
    println!("READY {}", json!({ "port": hub.port(), "info": hub.info() }));

    // 표준 입력 한 줄 = 명령 하나. 입력이 닫히면(테스트 종료) 같이 끝난다.
    let mut stdin = tokio::io::stdin();
    let mut buffer = [0u8; 256];
    loop {
        let read = stdin.read(&mut buffer).await.unwrap_or(0);
        if read == 0 {
            break;
        }
        for command in String::from_utf8_lossy(&buffer[..read]).lines() {
            match command.trim() {
                "pair" => println!("QR {}", json!(hub.pairing_start().map_err(str::to_owned))),
                "phones" => println!("PHONES {}", hub.phones().expect("phones")),
                "entitlement" => println!("ENTITLEMENT {}", json!(hub.entitlement())),
                "light" => {
                    let hub = hub.clone();
                    tokio::spawn(async move {
                        let result = hub.call_phone(None, "light.set", json!({ "remoteId": "ble-1", "patch": { "on": true } })).await;
                        println!("LIGHT {}", json!(result.map_err(|e| e.code)));
                    });
                }
                _ => {}
            }
        }
    }
}
