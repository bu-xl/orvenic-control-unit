//! Hue Bridge 로컬 HTTPS. Bridge 인증서는 Signify(Philips Hue)의 사설 루트 CA가 서명하고
//! 주소가 IP라 이름 검사가 맞지 않는다. 그래서 Hue 루트 CA 두 개만 신뢰하고 이름 검사는 끈다.
//! (2021년 이전 펌웨어의 자체 서명 인증서는 받지 않는다. Hue 앱에서 Bridge를 업데이트해야 한다.)

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr};
use std::time::{Duration, Instant};

use mdns_sd::{ServiceDaemon, ServiceEvent};
use reqwest::{Certificate, Client, Method};
use serde_json::{json, Value};

pub struct Hue(Client);

/// 이 컴퓨터가 Bridge에 보낼 수 있는 경로: 연결 승인, Bridge 식별, 조명 리소스
fn path_allowed(path: &str) -> bool {
    let plain = path.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'/' | b'-' | b'_'));
    plain && (path == "/api" || path == "/api/0/config" || path.starts_with("/clip/v2/resource/"))
}

impl Hue {
    pub fn new() -> Result<Self, String> {
        let mut builder = Client::builder()
            .timeout(Duration::from_secs(5))
            .tls_built_in_root_certs(false)
            .danger_accept_invalid_hostnames(true)
            .no_proxy();
        for cert in Certificate::from_pem_bundle(include_bytes!("../hue-ca.pem")).map_err(|e| e.to_string())? {
            builder = builder.add_root_certificate(cert);
        }
        builder.build().map(Self).map_err(|e| e.to_string())
    }

    /// 사설망 IPv4의 Bridge에만 요청한다. 실패는 코드로만 알린다.
    pub async fn request(&self, ip: &str, method: &str, path: &str, body: Option<&Value>, app_key: Option<&str>) -> Result<(u16, Value), &'static str> {
        let address: Ipv4Addr = ip.parse().map_err(|_| "invalid_ip")?;
        if !(address.is_private() || address.is_link_local()) {
            return Err("invalid_ip");
        }
        let method = match method {
            "GET" => Method::GET,
            "PUT" => Method::PUT,
            "POST" => Method::POST,
            _ => return Err("invalid_method"),
        };
        if !path_allowed(path) {
            return Err("invalid_path");
        }
        let mut request = self.0.request(method, format!("https://{address}{path}"));
        if let Some(key) = app_key {
            request = request.header("hue-application-key", key);
        }
        if let Some(body) = body {
            request = request.json(body);
        }
        let response = request.send().await.map_err(|e| if e.is_timeout() { "timeout" } else { "unreachable" })?;
        let status = response.status().as_u16();
        Ok((status, response.json().await.unwrap_or(Value::Null)))
    }
}

/// 같은 네트워크의 Hue Bridge를 mDNS로 찾는다. 기다리는 동안 스레드를 막는다.
pub fn discover(daemon: &ServiceDaemon, wait: Duration) -> Vec<Value> {
    const SERVICE: &str = "_hue._tcp.local.";
    let Ok(events) = daemon.browse(SERVICE) else {
        return Vec::new();
    };
    let deadline = Instant::now() + wait;
    let mut found = HashMap::new();
    while let Ok(event) = events.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
        let ServiceEvent::ServiceResolved(info) = event else {
            continue;
        };
        let ip = info.get_addresses().iter().find_map(|a| match a {
            IpAddr::V4(v4) => Some(v4.to_string()),
            IpAddr::V6(_) => None,
        });
        let id = info.get_property_val_str("bridgeid").unwrap_or_default().to_lowercase();
        if let (Some(ip), false) = (ip, id.is_empty()) {
            let name = info.get_fullname().split('.').next().unwrap_or("Hue Bridge").to_owned();
            found.insert(id.clone(), json!({ "id": id, "ip": ip, "name": name }));
        }
    }
    let _ = daemon.stop_browse(SERVICE);
    found.into_values().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trusts_only_the_two_hue_roots_and_builds() {
        assert_eq!(Certificate::from_pem_bundle(include_bytes!("../hue-ca.pem")).unwrap().len(), 2);
        Hue::new().unwrap();
    }

    #[tokio::test]
    async fn refuses_public_hosts_and_other_paths_before_sending() {
        let hue = Hue::new().unwrap();
        assert_eq!(hue.request("8.8.8.8", "GET", "/api/0/config", None, None).await, Err("invalid_ip"));
        assert_eq!(hue.request("evil.example.com", "GET", "/api/0/config", None, None).await, Err("invalid_ip"));
        assert_eq!(hue.request("192.168.0.2", "DELETE", "/clip/v2/resource/light/1", None, None).await, Err("invalid_method"));
        for path in ["/", "/api/0/config?x=1", "/clip/v2/resource/../../api", "/clip/v1/x", "//evil.example.com/"] {
            assert_eq!(hue.request("192.168.0.2", "GET", path, None, None).await, Err("invalid_path"), "{path}");
        }
        assert!(path_allowed("/clip/v2/resource/grouped_light/0a1b-2c"));
    }
}
