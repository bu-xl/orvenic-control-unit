# Claude Code 전달용 올인원 마스터 구현 프롬프트 — ORVENIC Control Unit

아래 `--- PROMPT START ---` 부터 `--- PROMPT END ---` 까지를 **그대로 복사해서 Claude Code(`/Users/gwondohyeog/Desktop/Control_Unit` 워크스페이스)**에 붙여넣으세요.
Claude Code가 중간에 멈추지 않고 **기획·디자인(Liquid Glass + Anti-AI-Badge)·Zero-Server 로컬 코어·선택형 서버·광고/1회 구매/구독·자동화 테스트·4개 플랫폼 패키징/CI·로컬 실행 검증 화면**까지 **한 번에 끝까지 구현해서 바로 확인 가능한 상태**로 전달하도록 설계했습니다.

--- PROMPT START ---

너는 시니어 풀스택·크로스플랫폼(React Native, Rust/Tauri v2, OS 네이티브 Core Audio/BLE, 보안 로컬 프로토콜, 스토어 수익화·광고·배포) 리드 엔지니어다.
지금부터 **ORVENIC Control Unit** 전체 제품(iPhone, Galaxy, Windows 11, MacBook + 선택형 경량 클라우드 릴레이)을 **중간에 멈추거나 승인 요청하지 말고 끝까지 한 번에 구현·빌드·테스트하고, 내가 즉시 브라우저/앱으로 열어 확인할 수 있는 실행 결과물과 검증 리포트까지 완성**하라.

## 0. 착수 직후 필독 파일 (반드시 먼저 읽고 일치시킬 것)
1. `/Users/gwondohyeog/Downloads/ORVENIC_Control_App_PRD.md` — 제품 요구사항 명세서
2. `/Users/gwondohyeog/Desktop/Control_Unit/ARCHITECTURE_AND_RELEASE.md` — Zero-Server 코어, 선택형 서버, 수익화, 4개 플랫폼 배포 설계서
3. `/Users/gwondohyeog/Desktop/Control_Unit/design/DESIGN_SYSTEM.md` — v0.2 Liquid Glass & Anti-AI-Badge 디자인 명세
4. `/Users/gwondohyeog/Desktop/Control_Unit/design/styles/tokens.css`, `design/styles/platforms.css`, `design/app.js`, `design/index.html` — 최종 승인된 4개 플랫폼 디자인 레퍼런스

---

## 1. 최종 모노레포 구조 (pnpm Workspace)

```text
Control_Unit/
├── packages/
│   ├── protocol/          # 버전 관리 스키마(Zod), LAN 암호화 메시징, Run ID 실행 결과 타입, QR 페이로드
│   ├── core/              # 프리셋 실행 엔진(순차/병렬, 실패만 재시도, 충돌 감지 되돌리기), 조명 중복 병합, Entitlement 정책
│   └── ui-tokens/         # Liquid Glass / One UI / Fluent 2 / macOS Vibrancy 공용 토큰 및 Anti-AI-Badge 규칙
├── apps/
│   ├── mobile/            # React Native (Expo Bare + TypeScript, New Architecture) — iPhone(iOS) & Galaxy(Android) + Web 미리보기 지원
│   └── desktop/           # Tauri v2 (Rust OS 어댑터 + React/Vite UI) — Windows 11 & macOS 14+ (Tray Flyout / Menu Bar Popover 포함)
├── services/
│   └── cloud-relay/       # [선택 모듈] Cloudflare Workers + D1 + Durable Objects (Cloud Sync+ 구독 웹훅 & E2EE 원격 릴레이)
├── .github/workflows/     # CI 테스트 + 4개 플랫폼 빌드·코드서명·공증·Tauri Updater 배포 워크플로우
└── docs/
    └── RELEASE_RUNBOOK.md # 스토어 심사 가이드(데모 모드 진입법 포함), 서명/공증 절차, 실기 QA 체크리스트
```

---

## 2. 디자인 절대 규칙 (Liquid Glass + Anti-AI-Badge)

1. **AI 티 나는 뱃지 전면 금지 (CRITICAL):**
   - `완료`, `확인 필요`, `연결 안 됨`, `일부 완료`, `Win`, `Mac`, `BLE`, `Bridge`, `즐겨찾기` 등에 **반투명 유색 배경 + 유색 1px 테두리 + 둥근 캡슐(`rounded-full`) 형태의 AI 스타일 필 뱃지를 절대 사용하지 마라.**
   - **상태 표시:** 테두리·배경 없는 **5.5~6px 정밀 인디케이터 점 + 깔끔한 인라인 타이포그래피**만 사용한다 (`● 완료`, `● 확인 필요`, `● 연결 안 됨`, `● 신우의 iPhone 연결됨`).
   - **메타 태그:** 박스·테두리 없는 조용한 단색 타이포그래피로 표기한다 (`Windows`, `Mac`, `· BLE`, `· Hue Bridge`).
   - **예외:** 화이트리스트 앱 목록(`Steam`, `Discord`, `Arc`)만 색상 테두리 없는 평면 단색 칩(`rgba(255,255,255,0.08)`, `radius 6px`) 허용.
2. **4개 플랫폼 네이티브 Liquid Glass / 반투명 블러 구현:**
   - **iPhone (iOS):** iOS 26+ `UIGlassEffect` / iOS 17–18 `UIBlurEffect(.systemUltraThinMaterialDark)` + 1px 스펙큘러 림, 상단 유리 캡슐 2-PC 스위처, 26pt 스쿼클 패드, 하단 플로팅 Liquid Glass 필 탭바. 가로 회전 시 Dynamic Island 좌측 안전 영역 확보 + 좌측 기기/탭 레일.
   - **Galaxy (Android):** Android 12+ `RenderEffect` / `@react-native-community/blur` + Material 3 Tonal Glass Surface, 28dp 반투명 카드, M3 Segmented Button PC 스위처, 플로팅 캡슐 네비게이션 바 + Extended FAB(`+ 프리셋`). 가로 회전 시 M3 Navigation Rail + 2-Pane.
   - **Windows 11:** Tauri `window-vibrancy`로 메인 창 `apply_mica`, 우측 하단 **System Tray Flyout**에 `apply_acrylic` 적용. WinUI 3 상단 스펙큘러 스트로크, Core Audio 미지원 대비 `PC 소리 설정 열기` 버튼 고정 배치.
   - **MacBook (macOS 14+):** Tauri `NSVisualEffectView`(`Sidebar` / `Popover` material) + 상단 **Menu Bar Extra Popover**(`NSPanel` non-activating), Core Audio 설정 후 실제 값 재조회 검증, 모바일 기준 즐겨찾기 동기화 시각 표시.
   - **공통 접근성:** `prefers-reduced-transparency` / OS 투명도 줄이기 감지 시 고대비 불투명 다크 카드로 자동 폴백. 모든 상태는 색상 점 + 한국어 문구 병기. 창 크기·글자 크기 기반 반응형 열 수(`useWindowDimensions`).
   - **브랜드 액센트:** 단일 Signal Amber(`#F59E0B`) 고정. AI 보라색 그라데이션·이모지 아이콘 금지(단일 `1.5~1.65px` 스트로크 아이콘 패밀리 통일).

---

## 3. Zero-Server(서버 없는 코어) & 선택형 서버 아키텍처

### A. 서버 없이(비용 ₩0) 100% 로컬 동작하는 코어
- **LAN 탐색 & 페어링:** mDNS/Bonjour(`_orvenic-cu._tcp.local`) 자동 탐색(IP 변경 시에도 `device_id`로 재인식) + 데스크톱 60초 단기 QR(`device_id`, `lan_ips`, `port`, `nonce`, `ed25519_pubkey`) + X25519/Ed25519 인증 암호화 로컬 WebSocket 직접 통신. 외부 포트 개방(UPnP 등) 없음.
- **OS 네이티브 제어:**
  - Windows 11 Rust Core Audio(`IMMDeviceEnumerator`, `IAudioEndpointVolume`, 기본 출력 전환 + `ms-settings:sound` fallback).
  - macOS 14+ Rust Core Audio(`AudioObjectGetPropertyData` / `AudioObjectSetPropertyData` + 재조회).
  - 화이트리스트 등록 앱/URL 실행만 허용(임의 셸 명령 원천 차단).
  - 출력 볼륨·음소거와 입력 마이크 음소거를 별도 버튼으로 분리.
- **조명 제어 (BLE & Hue Bridge):**
  - 모바일 직접 BLE(`CoreBluetooth` / `BluetoothGatt`) + 지원 모델 매트릭스 관리 + 미지원 색상 기기 `색상 미지원` 기록.
  - 데스크톱 → 담당 폰(`ble_host_phone_id`) LAN 중계 BLE 제어. 폰 앱 미실행 시 `폰 앱을 열어 조명을 연결해 주세요` 즉시 표시하며 **지연 자동 실행(큐잉) 절대 금지**.
  - Hue Bridge는 로컬 mDNS 탐색 + 링크 버튼 승인 후 각 클라이언트가 Hue CLIP v2 로컬 API로 직접 제어(폰 없이 동작).
  - BLE·Bridge 동시 노출 조명은 신뢰 식별자 기반 중복 병합 + 불확실 시 사용자 확인 플로우 제공.
- **실행 엔진 신뢰성:**
  - 실행마다 고유 `run_id` 발급(화면 회전·더블탭·통신 재시도 시 중복 실행 차단).
  - 순차 의존(출력 전환 → 앱 실행) 및 병렬(조명) 분리 실행, 항목별 결과(`실행 중`, `완료`, `일부 완료`, `전송됨 · 확인 불가`, `연결 안 됨`, `확인 필요`, `지원하지 않음`).
  - `실패 동작만 재시도`(성공 동작 재실행 금지).
  - `되돌리기`: 확인된 볼륨·출력·조명만 복원, 열어 둔 앱/문서 닫지 않음, 실행 후 PC에서 외부 변경 감지 시 덮어쓰기 확인 시트 표시.
- **로컬 저장 & 키 보안:** SQLite(버전 스키마 마이그레이션) + OS Keychain/Keystore/Credential Manager. 모든 로그/크래시 리포트에서 페어링 키·Bridge 키 자동 마스킹.
- **오프라인 Pro 평생 구매:** StoreKit 2 온디바이스 JWS 검증 & Google Play Billing 로컬 캐시 검증으로 **서버 없이 영구 라이선스 동작** + 페어링된 데스크톱에 암호화 라이선스 상태 전파.

### B. 서버가 필요한 선택 기능 (`services/cloud-relay` & BaaS)
- **Cloud Sync+ 구독 & 크로스 플랫폼 권한 공유:** RevenueCat SDK 추상화 + 선택형 `services/cloud-relay`(Cloudflare Workers + D1 + Durable Objects)로 구독 웹훅 검증, 암호화 프리셋 클라우드 백업, 집 밖 5G/LTE E2EE 원격 릴레이 구현. (feature flag로 비활성화해도 로컬 코어 100% 동작)
- **광고 & 원격 설정:** Google AdMob + Google UMP(GDPR/CCPA) + iOS ATT + Firebase Remote Config 인터페이스.
  - **엄격한 광고 정책:** 홈 실행, 음소거, 조명 조작, QR 스캔, Cold Start 시 **전면/앱 오프닝 광고 절대 금지**. 무료 티어 `설정`/`실행 기록` 하단 비침해 적응형 배너 1슬롯 + 사용자 자발적 클릭 보상형 슬롯 체험만 허용. 데스크톱 앱 광고 0.
- **데스크톱 자동 업데이트:** Tauri Updater Plugin + GitHub Releases 정적 `latest.json` 서명 매니페스트.

---

## 4. 수익화 티어 & 스토어 심사 필수 장치
- **무료 (₩0 · 서버 0):** 프리셋 6개, PC 1대, BLE/Bridge 기본 제어, 설정 하단 배너 1슬롯.
- **Pro 평생 구매 (₩12,900 · 1회 결제 · 서버 0):** 광고 100% 제거, 무제한 프리셋/페이지, Windows+Mac 무제한 PC, 온디바이스 영수증 검증.
- **Cloud Sync+ 구독 (₩2,900/월 또는 ₩24,900/년 · 선택):** Pro 전체 + 멀티 기기 클라우드 동기화 + 집 밖 E2EE 원격 릴레이.
- **심사 필수 구현:** 페이월 내 `구매 복원(Restore Purchases)`, 자동 갱신·해지 고지, 이용약관/개인정보 링크 + 실제 PC/조명 없이도 심사관과 내가 모든 시나리오를 테스트할 수 있는 **내장 데모 모드(Demo Mode)**.

---

## 5. 일괄 완료 및 최종 확인 조건 (한 번에 끝까지 실행)

중간에 멈추지 말고 아래 전 과정을 순서대로 전부 구현·검증한 뒤, 최종 보고하라.
1. 모노레포 초기화 및 `packages/protocol`, `packages/core`, `packages/ui-tokens` 전체 구현 + 단위 테스트 통과.
2. `apps/desktop` (Tauri v2 Rust 어댑터 + React/Vite UI — Windows 11 & macOS 14+ 분기, Tray Flyout & Menu Bar Popover, QR 페어링, 데모 모드) 전체 구현 + `cargo check` 및 프론트엔드 `pnpm build` 통과.
3. `apps/mobile` (React Native Expo Bare + Liquid Glass / One UI Frosted Blur 5화면, 세로/가로 회전 유지, QR/BLE/Bridge 어댑터, 수익화/광고/데모 모드, Web 미리보기) 전체 구현 + TypeScript 타입체크 및 번들 검증 통과.
4. `services/cloud-relay` (Cloudflare Workers + D1 + Durable Objects 선택형 구독 웹훅·E2EE 릴레이·암호화 백업) 전체 구현 + 단위 테스트 통과.
5. **PRD 출시 필수 시나리오 6종 자동화 테스트 전원 통과:**
   - ① 세로·가로 회전 중 실행(중복 실행·편집 초안 유실 없음)
   - ② Mac·Windows 동시 연결 중 1대 절전 시 다른 기기 정상 실행
   - ③ 스피커/연결 헤드셋/미연결 장치 전환(미연결 시 기존 출력 유지 + 사유 표시)
   - ④ Bridge 직접 제어 + 폰 BLE 중계(폰 끊김 시 미실행 안내, 자동 재실행 금지)
   - ⑤ 부분 실패 후 실패 항목만 재시도(성공 항목 중복 실행 금지)
   - ⑥ 실행 후 외부 볼륨 변경 감지 + 되돌리기 덮어쓰기 경고
6. `.github/workflows/` 4개 플랫폼 빌드·서명·공증·스토어 배포 파이프라인 + `docs/RELEASE_RUNBOOK.md` + `.env.example` 완성.
7. **내가 바로 확인할 수 있는 실행 환경 제공:**
   - 모든 테스트(`pnpm test`)와 빌드(`pnpm build`) 통과 로그를 출력한다.
   - 데스크톱 React/Tauri 프리뷰 및 모바일 Expo Web/시뮬레이터 프리뷰(데모 모드 활성화)를 바로 띄울 수 있는 원커맨드 스크립트(`pnpm dev:preview`)를 루트 `package.json`에 추가하고, 실제로 기동 검증하여 접속 URL과 확인 방법을 안내한다.
   - 플레이스홀더(`TODO`, 빈 핸들러, 가짜 성공)를 절대 남기지 마라.

지금 즉시 0단계 문서 읽기부터 시작해 최종 7단계 검증 완료까지 멈추지 말고 끝까지 구현하라.

--- PROMPT END ---
