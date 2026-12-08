# ORVENIC Control Unit — 서버리스(Zero-Server) · 하이브리드 아키텍처, 수익화(광고·구매·구독) 및 4개 플랫폼 배포 설계서

**기준 기획서:** `ORVENIC_Control_App_PRD.md` · **디자인 레퍼런스:** `design/index.html` (v0.2 Liquid Glass)

---

## 1. 핵심 원칙: Local-First (서버 없이 동작하는 코어) + 선택형 경량 클라우드

> **서버 유지비 ₩0으로 첫 출시(v1.0)를 완성**하고, 실제로 서버가 필요한 기능(크로스 플랫폼 구독 동기화, 집 밖 원격 제어 등)만 **모듈형 플러그인**으로 분리합니다.

### A. 서버 없이 100% 로컬로 구현하는 영역 (Zero-Server Core)

| 기능 영역 | 서버 없이 구현하는 구체적 기술 방식 |
| --- | --- |
| **기기 자동 탐색 (Windows · Mac)** | **mDNS / Bonjour (DNS-SD)** 서비스 타입 `_orvenic-cu._tcp.local` 브로드캐스트. IP가 바뀌어도 `device_id`(영구 UUID)로 동일 PC를 자동 재발견. |
| **페어링 & 암호화 통신** | 데스크톱이 **단기(60초) QR 코드**에 `{ device_id, lan_ips, port, pairing_nonce, ed25519_pubkey }`를 표시 → 모바일 스캔 → **X25519 키 교환 + Ed25519 서명 검증 + TLS(자체 서명 핀닝) 또는 Noise Protocol(XX)** 기반 로컬 WebSocket/HTTP 직접 통신. 외부 포트 개방(UPnP/포트포워딩) 없음. |
| **PC 오디오 · 앱 제어** | - **Windows 11:** Tauri v2 Rust 어댑터 (`windows-rs` Core Audio `IMMDeviceEnumerator`, `IAudioEndpointVolume`, 기본 출력 전환 PoC 검증 + 미지원 장치 `ms-settings:sound` fallback).<br>- **macOS 14+:** Core Audio `AudioObjectGetPropertyData` / `AudioObjectSetPropertyData` + `open -a` 화이트리스트 실행.<br>- 허용 목록에 등록된 앱/URL만 실행 허용(임의 셸 명령 차단). |
| **BLE 조명 직접 제어 & 데스크톱 중계** | - **모바일:** iOS `CoreBluetooth` / Android `BluetoothGatt` (`react-native-ble-plx` 또는 Expo Native Module)로 Hue BLE 등 지원 목록 기기 제어.<br>- **데스크톱 → 폰 → BLE:** 데스크톱이 로컬 암호화 WebSocket으로 담당 폰(`ble_host_phone_id`)에 명령 전달 → 폰이 BLE로 실행 후 결과를 반환. 폰 앱 미실행 시 **대기열(Queue) 없이 즉시 실패 반환**. |
| **Philips Hue Bridge 제어** | Bridge 로컬 mDNS(`_hue._tcp`) 탐색 → 물리 링크 버튼 승인으로 로컬 App Key 발급 → 클라이언트(폰/Win/Mac)가 **Hue CLIP v2 로컬 HTTPS API** 직접 호출. |
| **데이터 저장 & 보안 키** | - 프리셋/기기/실행 이력: 로컬 SQLite (`op-sqlite` / `tauri-plugin-sql`, 버전 스키마 마이그레이션 포함).<br>- 페어링 키·Bridge 키: iOS Keychain / Android Keystore / Windows Credential Manager / macOS Keychain. |
| **1회 평생 구매 (Pro Lifetime)** | **서버 불필요!** iOS는 **StoreKit 2 온디바이스 JWS 서명 검증**, Android는 **Google Play Billing Library (`queryPurchasesAsync`)**로 오프라인에서도 영구 권한 확인 및 `구매 복원(Restore)` 가능. |
| **개인 기기 간 백업/동기화 (무서버 대안)** | 자체 DB 서버 대신 OS 기본 개인 클라우드 활용 가능: Apple 생태계는 **iCloud Drive / CloudKit Private DB**, Android는 **Google Drive `appDataFolder`**, 또는 로컬 Wi-Fi QR/파일(`.orvenic-backup` 암호화 JSON) 직접 전송. |

---

### B. 서버(또는 경량 BaaS/Serverless)가 실제로 필요한 영역과 최적 해법

| 기능 영역 | 왜 서버가 필요한가? | 권장 최소 비용 아키텍처 |
| --- | --- | --- |
| **1. 구독(Subscription) & 교차 플랫폼 권한 공유** | iOS에서 결제한 구독을 Android/Windows/macOS에서 공유하거나, 구독 갱신/해지/환불/유예기간(Grace Period)을 안전하게 추적하려면 Apple/Google 서버 웹훅 수신 엔드포인트가 필요. | **1순위: RevenueCat** (월 매출 \$2,500까지 무료 · StoreKit 2 + Play Billing + 웹훅 + 대시보드 통합).<br>**자체 구축 시:** Cloudflare Workers + D1 (월 무료 할당량으로 초기 비용 \$0). |
| **2. 외부 네트워크(집 밖 5G/LTE) 원격 제어** | 집 안 공유기(NAT/방화벽) 뒤 PC를 외부에서 제어하려면 NAT 통과 중계(Relay) 또는 터널이 필요. | - **1단계(서버 0원):** Tailscale / WireGuard VPN 사용자 직접 연결 안내.<br>- **2단계(Cloud+ 구독 기능):** Cloudflare Workers Durable Objects(WebSocket Relay) 또는 경량 **TURN/Relay 서버** (종단간 E2EE 유지, 서버는 암호문만 전달). |
| **3. 광고(AdMob) & 원격 설정(Remote Config)** | 광고 송출, eCPM 최적화, 긴급 기능 스위치(예: 특정 OS 버그 시 광고 끄기, BLE 지원 기기 목록 원격 업데이트). | **Google AdMob SDK** + **Firebase Remote Config** (별도 백엔드 코드 작성 없이 무료 콘솔 운영). BLE 호환 기기 목록은 GitHub Pages / Cloudflare R2 정적 JSON으로 배포 가능. |
| **4. 데스크톱 자동 업데이트 배포** | Windows/macOS 연결 프로그램의 보안 패치·OS 호환성 업데이트를 사용자에게 자동 전달. | **Tauri Updater Plugin** + **GitHub Releases** (또는 Cloudflare R2)의 정적 `latest.json` 서명 매니페스트. 서버 운영비 ₩0. |
| **5. 크래시 리포트 & 제품 검증 지표** | PRD 9장 핵심 지표(PC 연결 완료율, 첫 프리셋 생성 시간, 실행 성공률, 7일 리텐션) 측정. | **Sentry** (크래시) + **PostHog / TelemetryDeck** (프라이버시 친화, 옵트인 동의, 기기명·IP·키 마스킹 필수). |

---

## 2. 수익화 설계 (광고 · 1회 구매 · 선택형 구독)

### 2.1 티어 구조 (사용자 반감 최소화 + PRD 가설 반영)

| 구분 | 무료 (Free · 서버 0) | Pro 평생 구매 (추천 · 1회 결제) | Cloud Sync+ (선택 구독 · v1.1+) |
| --- | --- | --- | --- |
| **가격** | **₩0** | **₩12,900** (검증 구간 ₩9,900~₩14,900) | **₩2,900 / 월** 또는 **₩24,900 / 년** |
| **서버 필요 여부** | 불필요 (100% 로컬) | 불필요 (온디바이스 스토어 검증) | 경량 서버 / RevenueCat 사용 |
| **프리셋 & 페이지** | 기본 프리셋 **6개**, 1페이지 | **무제한 프리셋**, 다중 대시보드 페이지 | Pro 전체 기능 포함 |
| **연결 PC 수** | PC 1대 (Win 또는 Mac) | **Windows + Mac 무제한 다중 PC** | 무제한 + 여러 폰/PC 자동 클라우드 동기화 |
| **조명 제어** | BLE + Hue Bridge 기본 제어 | 그룹 혼합 · 무제한 장면 · 고급 조건 | 집 밖 원격 릴레이 제어 (E2EE) |
| **광고** | 비침해형 제한적 배치 (아래 규칙) | **광고 100% 제거** | **광고 100% 제거** |

### 2.2 엄격한 광고 UX 원칙 (리모컨 앱 특성 보호)
리모컨 앱에서 버튼을 누르려는데 전면 광고가 뜨면 즉시 삭제됩니다. 다음 원칙을 코드 레벨로 강제합니다.
1. **절대 금지 구역:** 대시보드(홈) 프리셋 실행, 오디오 음소거/출력 전환, 조명 빠른 토글, QR 스캔, 앱 Cold Start(초기 실행) 시 **전면 광고(Interstitial) 및 앱 오프닝 광고 전면 금지**.
2. **허용 구역 (무료 티어 전용):**
   - `설정` 탭 최하단 및 `실행 기록` 하단에 **적응형 배너(Adaptive Banner) 1슬롯**만 배치 (Glass 컨테이너와 조화되는 어두운 프레임 + 명확한 `AD` 라벨).
   - **보상형 광고(Rewarded Ad, 완전 선택형):** 무료 사용자가 7번째 프리셋 슬롯이나 고급 아이콘 팩을 24시간 체험하고 싶을 때 사용자가 직접 클릭한 경우에만 노출.
3. **개인정보·심사 준수:**
   - iOS **ATT(App Tracking Transparency)** 팝업은 최초 온보딩 직후가 아니라 설정 진입 시점 또는 비개인화(NPA) 기본 송출 후 선택 요청.
   - 유럽/영국 등 **Google UMP (GDPR/CCPA) 동의 폼** SDK 필수 통합.
   - 데스크톱(Windows/macOS) 연결 프로그램에는 **광고를 넣지 않음** (신뢰성과 경량 상주 앱 경험 유지).

### 2.3 인앱 결제 / 구독 구현 디테일
- **필수 심사 요건:**
  - 페이월 화면에 `구매 복원(Restore Purchases)` 버튼, 이용약관/개인정보처리방침 링크, 구독 자동 갱신 및 해지 방법 명시.
  - 구독/구매 상태 변경 시 즉시 로컬 Entitlement 캐시 갱신 → 오프라인 상태에서도 유료 기능이 갑자기 잠기지 않도록 Grace Cache 유지.
  - **데스크톱 앱 라이선스 연동:** 모바일에서 Pro를 구매하면 페어링된 로컬 암호화 세션으로 데스크톱 앱에 `entitlement_proof`를 동기화하여 별도 데스크톱 결제 없이 모든 기능 해제.

---

## 3. 4개 플랫폼 네이티브 Liquid Glass 구현 매핑

| 플랫폼 | 구현 스택 | 실제 OS 네이티브 투명/블러 API 매핑 |
| --- | --- | --- |
| **iOS (iPhone)** | React Native (Expo Bare / New Architecture) | iOS 26+ `UIGlassEffect` (`expo-glass-effect` / 네이티브 브릿지) + iOS 17–18 fallback `UIBlurEffect(.systemUltraThinMaterialDark)` (`expo-blur`) + 1px 상단 스펙큘러 림 테두리. `AccessibilityInfo.isReduceTransparencyEnabled()` 감지 시 불투명 고대비 다크 카드로 자동 전환. |
| **Android (Galaxy)** | React Native + Skia / RenderEffect | Android 12+(API 31) `RenderEffect.createBlurEffect` / `@react-native-community/blur` + Material 3 Tonal Surface Overlay. 저사양·API 30 이하 fallback은 반투명 Tonal Surface + 부드러운 경계선으로 60fps 유지. |
| **Windows 11** | Tauri v2 + React + Vite | `window-vibrancy` 크레이트 `apply_mica` (메인 창) + `apply_acrylic` (System Tray Flyout), Windows 11 네이티브 둥근 모서리(`DWMWA_WINDOW_CORNER_PREFERENCE`), WinUI 3 스펙큘러 상단 스트로크. |
| **macOS 14+** | Tauri v2 + React + Vite | `NSVisualEffectView` (`HudWindow` / `Sidebar` / `Popover` material, `window-vibrancy` 크레이트) + `tauri-plugin-positioner` 기반 메뉴 막대 아이콘 하단 팝오버(`NSPanel` non-activating behavior로 전체화면 앱 위에서도 포커스 안 뺏기고 열림). |

---

## 4. 빌드 · 코드 서명 · 스토어 배포 파이프라인

1. **iOS (App Store / TestFlight)**
   - Xcode + EAS Build 또는 GitHub Actions (`macos-latest`).
   - `Info.plist` 필수 설명문: `NSLocalNetworkUsageDescription`, `NSBonjourServices` (`_orvenic-cu._tcp`, `_hue._tcp`), `NSBluetoothAlwaysUsageDescription`, `NSCameraUsageDescription`(QR 스캔), `NSUserTrackingUsageDescription`(광고 시).
   - App Store 심사 노트: 실제 PC/조명 없이도 심사관이 UI·프리셋·페이월을 검증할 수 있도록 **심사용 데모 모드(Demo Mode)** 제공 필수! (매우 중요 — 하드웨어 연동 앱 리젝 1순위 원인 방지).
2. **Android (Google Play Console)**
   - Gradle Release `.aab` 서명 (Play App Signing).
   - `AndroidManifest.xml`: Android 12+ `BLUETOOTH_SCAN` (`neverForLocation`), `BLUETOOTH_CONNECT`, `CAMERA`, `NEARBY_WIFI_DEVICES`, `ACCESS_NETWORK_STATE`.
   - Google Play 데이터 보안(Data Safety) 폼에 로컬 전용 처리 + AdMob/RevenueCat SDK 수집 항목 정확히 기재.
3. **Windows 11 (Microsoft Store MSIX & 직접 배포 NSIS)**
   - `tauri-action` (GitHub Actions `windows-latest`) → `NSIS` 인스톨러 + `MSIX` 패키지 동시 생성.
   - **Azure Trusted Signing** (구 EV 인증서 대체, 월 \$9.99)으로 SmartScreen 경고 제거.
   - Windows 방화벽 로컬 네트워크 인바운드 허용 규칙을 인스톨러 단계에서 자동 등록.
4. **macOS 14+ (Direct DMG Notarized & Mac App Store 선택)**
   - **직접 배포(Developer ID Application + `notarytool` 공증 DMG) 권장**: Core Audio 제어, 다른 앱 실행, mDNS, 백그라운드 로그인 항목 등록 시 Mac App Store 샌드박스 제약을 피할 수 있음.
   - Apple Silicon(`aarch64-apple-darwin`) + Intel(`x86_64-apple-darwin`) Universal Binary 빌드 + `tauri-plugin-updater` 서명 자동 업데이트.
