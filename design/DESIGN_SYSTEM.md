# ORVENIC Control Unit — 멀티 플랫폼 UI/UX 디자인 명세서 (v0.2 Liquid Glass)

**버전** 0.2 · **기준 문서** `ORVENIC_Control_App_PRD.md` · `ARCHITECTURE_AND_RELEASE.md` · **대상 플랫폼** iPhone(iOS), Galaxy(Android), Windows 11, MacBook(macOS 14+)

---

## 1. 브랜드 비주얼 방향성 (Design Read)

> **Platform-Native Liquid Glass + Signal Amber** — 각 OS 고유의 반투명 블러·유리 굴절 문법 위에 책상 조명과 하드웨어 LED를 상징하는 Signal Amber(`#F59E0B`)를 결합한 데스크 컨트롤 콘솔 인터페이스.

- **OS별 네이티브 투명·블러 전략:**
  - **iPhone (iOS):** Liquid Glass 굴절 스펙큘러 림 + 26pt 스쿼클 글래스 패드 + 하단 플로팅 글래스 필 탭바 (`UIGlassEffect` / `UIBlurEffect` + 투명도 줄이기 폴백).
  - **Galaxy (Android):** One UI + Material 3 밀키 프로스트 블러 + 28dp 반투명 톤 카드 + 플로팅 캡슐 네비게이션 바 (`RenderEffect` + M3 Tonal fallback).
  - **Windows 11:** Fluent Design 2 Mica Alt 메인 창 + Acrylic System Tray Flyout + 반투명 작업 표시줄 (`window-vibrancy` `apply_mica` / `apply_acrylic`).
  - **MacBook (macOS 14+):** Liquid Glass Menu Bar Extra Popover + 반투명 Vibrancy 사이드바 창 (`NSVisualEffectView` + `NSPanel`).
- **Anti-AI-Badge 원칙 (필수):** 모든 상태(`완료`, `확인 필요`, `연결 안 됨`, `일부 완료`) 및 메타 태그(`Windows`, `Mac`, `BLE`, `Bridge`)에 **색상 배경 + 색상 1px 테두리 + 둥근 캡슐(`rounded-full`) 형태의 AI 티 나는 뱃지 사용을 전면 금지**합니다.
  - 상태 표시는 테두리·배경 없는 **6px 인디케이터 점 + 깔끔한 인라인 타이포그래피(`● 완료`, `● 확인 필요`, `● 연결 안 됨`)**만 사용합니다.
  - 플랫폼/전송방식 메타 정보는 **조용한 단색 캡션(`Windows`, `Mac`, `· BLE`, `· Hue Bridge`)**으로 처리합니다.
  - 앱 화이트리스트 등 목록 토큰에 한해 색상 테두리 없는 평면 단색 칩(`rgba(255,255,255,0.08)`, `radius 6px`)만 제한적으로 허용합니다.
- **수익화·광고 UX 규칙:** 프리셋 실행·음소거·조명 제어·QR 스캔 중에는 전면 광고 절대 금지. 무료 티어 `설정` 하단 비침해 배너 1슬롯 + `Pro 평생 구매(₩12,900 · 서버 불필요)` / `Cloud Sync+ 구독(선택)` 페이월 시트를 프로토타입에 반영했습니다.

- **단일 브랜드 액센트 원칙:** AI 보라색·네온 그라데이션을 배제하고, 책상 조명과 하드웨어 LED를 연상시키는 **Signal Amber (`#F59E0B`)** 하나로 통일했습니다.
- **비색상 중복(접근성) 원칙:** 모든 연결·실행 상태는 색상 점(`status-dot`)과 **명시적 한국어 문구 배지**를 항상 함께 표기합니다.
  - `완료` / `연결됨` → Emerald (`#22C55E`)
  - `일부 완료` / `전송됨 · 확인 불가` / `확인 필요` → Amber (`#F59E0B`)
  - `연결 안 됨` / `미연결` / `폰 앱 필요` → Coral Red (`#EF4444`)
  - `Hue Bridge 직접` → Sky (`#38BDF8`) · `색상 미지원` / `대기 중` → Zinc (`#71717A`)
- **타이포그래피:** 한글 가독성이 뛰어난 `Pretendard`를 기준으로 각 OS 시스템 폰트(`SF Pro`, `Roboto`, `Segoe UI Variable`)와 조화시키고, 볼륨·밝기·기기 ID·실행 ID 등 계측 수치는 `JetBrains Mono` / `SF Mono` 등폭 폰트를 적용합니다.

---

## 2. 4개 플랫폼 맞춤 적응 매트릭스

| 항목 | iOS (iPhone 16 Pro) | Android (Galaxy S22) | Windows 11 (Tauri + React) | macOS 14+ (Tauri + React) |
| --- | --- | --- | --- | --- |
| **디자인 시스템** | Apple HIG Dark Tactile | Material 3 Expressive Dark | Fluent Design 2 (Mica Dark) | macOS HIG (Dark Vibrancy) |
| **배경 / 표면 계층** | `#000000` OLED 블랙 → `#141416` → `#1C1C1F` | `#111318` → `#181B21` → `#1E2128` → `#282C35` (Tonal) | Mica `#1E1F22` → Layer `#27282C` → Card `#2E3035` | `#1D1E22` + 반투명 사이드바 `rgba(28,29,34,0.86)` |
| **코너 반경 체계** | 패드 `22pt`, 카드 `20pt`, 스위처 `14pt` | 패드 `28dp`, 카드 `24dp`, FAB `16dp`, 필 `999dp` | 창 `10px`, 카드 `8px`, 컨트롤 `5px` | 창 `14pt`, 팝오버 `14pt`, 카드 `10pt`, 버튼 `7pt` |
| **주요 내비게이션** | 세로: 하단 4-Tab Bar<br>가로: 좌측 기기·탭 레일 | 세로: M3 Pill Navigation Bar + Extended FAB<br>가로: 좌측 M3 Navigation Rail + PC 사이드 패널 | 좌측 NavigationView (3px Amber 활성 필) + 우측 하단 **System Tray Flyout** | 좌측 Vibrancy Sidebar (트래픽 라이트) + 상단 **Menu Bar Extra Popover** |
| **상단 PC 전환** | 2-PC 원탭 세그먼트 바 (볼륨·출력 요약 포함) | Material 3 Outlined Segmented Button | 로컬 기기 헤더 + 모바일 동기화 시각 배지 | 통합 툴바 헤더 + 로컬 네트워크 권한 배지 + QR 버튼 |
| **보안 키 저장소** | iOS Keychain | Android Keystore | Windows Credential Manager | macOS Keychain |

---

## 3. 핵심 PRD 시나리오별 UX 설계

### 3.1 세로 · 가로 방향 전환 (iOS & Android)
- 방향 값(`portrait`/`landscape`)에 열 개수를 하드코딩하지 않고 **창 폭과 글자 크기**에 따라 1열 → 2열 → 3~4열로 유연하게 배치합니다.
- **회전 시 상태 유지:** 선택된 PC, 현재 탭, 프리셋 편집 초안, QR 스캔 세션, 마지막 실행 결과 카드를 모두 유지하며 중복 실행을 방지(실행 ID 부여)합니다.
- **안전 영역 대응:** iOS 가로 모드에서 Dynamic Island 좌측 34px 안전 영역을 확보하고, Android 펀치홀 영역과 하단 제스처 바 가림을 방지합니다.

### 3.2 프리셋 실행 · 부분 실패 · 재시도 · 되돌리기
- **인라인 상태 유지:** 홈 패드 하단에 `게임 시작 · 조명 1개 연결 안 됨`과 같은 핵심 결과가 남습니다.
- **단계별 결과 카드:** 순차 동작(`1. 헤드셋 전환 → 2. Steam 열기`)과 병렬 조명 동작의 상태를 각각 `완료`, `전송됨 · 확인 불가`, `연결 안 됨`으로 구분합니다.
- **실패 동작만 재시도:** 이미 완료된 Steam 실행이나 출력 전환을 반복하지 않고 실패한 BLE 조명 동작만 단독 재실행합니다.
- **충돌 감지 되돌리기:** 프리셋 실행 후 PC에서 볼륨을 직접 변경했다면 덮어쓰기 경고 시트를 먼저 보여주고, 열어 둔 앱·문서는 절대 강제 종료하지 않습니다.

### 3.3 데스크톱 트레이 / 메뉴 막대 & BLE 폰 중계 UX
- **빠른 진입:** Windows 작업 표시줄 트레이 플라이아웃과 macOS 메뉴 막대 팝오버에서 `현재 출력 장치`, `즐겨찾기 프리셋 4개`, `조명 그룹`, `폰 연결 상태`를 1클릭으로 조작합니다.
- **BLE 중계 vs Hue Bridge 구분:**
  - BLE 조명에는 `BLE` 배지와 `신우의 iPhone을 통해 연결` 문구를 표시합니다.
  - 폰 앱이 닫혀 있거나 연결이 끊기면 즉시 `폰 앱을 열어 조명을 연결해 주세요` 안내를 노출하고, **요청을 지연 자동 실행하지 않음**을 명시합니다.
  - Hue Bridge 조명은 `Hue Bridge 직접` 배지를 표시해 폰 연결 여부와 무관하게 즉시 제어 가능함을 알립니다.
- **Windows Core Audio 안전장치:** OS/장치 조합별 기본 출력 전환 실패에 대비해 오디오 탭 상단에 `PC 소리 설정 열기` 바로가기를 제공합니다.

---

## 4. 전달 파일 구성

```text
design/
├── index.html          # 4개 플랫폼 실시간 연동 통합 디자인 쇼케이스
├── ios.html            # iOS (iPhone 16 Pro) 단독 인터랙티브 프로토타입
├── android.html        # Android (Galaxy S22 · Material 3) 단독 프로토타입
├── windows.html        # Windows 11 (Fluent 2 · 트레이 플라이아웃) 프로토타입
├── macos.html          # macOS 14+ (메뉴 막대 팝오버 + Vibrancy) 프로토타입
├── styles/
│   ├── tokens.css      # 공용 브랜드 토큰 + 4개 OS 네이티브 토큰
│   └── platforms.css   # OS별 컴포넌트·디바이스 프레임 스타일
├── app.js              # 실시간 상태 엔진 (회전·부분실패·재시도·되돌리기·BLE 중계)
├── previews/           # 4개 플랫폼 렌더링 검증 스크린샷 (PNG)
└── DESIGN_SYSTEM.md    # 본 디자인 명세서
```
