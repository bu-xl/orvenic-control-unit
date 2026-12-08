# 출시 런북

자동화가 하지 않는 일(계정·키·스토어·실기 확인)을 사람이 순서대로 하는 문서다.
CI는 빌드·테스트·서명된 산출물까지만 만들고, **배포·스토어 업로드·운영 서버 변경은 하지 않는다.**

---

## 0. 한눈에

| 대상 | 산출물 | 만드는 곳 | 사람이 할 일 |
|---|---|---|---|
| Windows | NSIS 설치 파일 + 업데이트 서명 | `desktop-release` (태그 `v*`) | Release 초안 확인 후 공개 |
| macOS | Universal DMG(공증) + 업데이트 서명 | `desktop-release` | 같음 |
| Android | 서명된 `.aab` | `mobile-release` (수동 실행) | Play Console 업로드 |
| iOS | 서명 없는 컴파일 확인 | `mobile-release` | Xcode Organizer에서 Archive·업로드 |
| 클라우드 릴레이 | Worker | 로컬 `wrangler deploy` | 아래 2절 |

---

## 1. 비밀값 위치

| 이름 | 넣는 곳 | 비고 |
|---|---|---|
| `TAURI_SIGNING_PRIVATE_KEY` | GitHub 시크릿 | 파일 `~/.orvenic/control-unit-updater.key`의 **내용**. 파일은 레포 밖에 있고 커밋하지 않는다. 암호 없음 → `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`는 빈 값 |
| `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`(앱 암호), `APPLE_TEAM_ID` | GitHub 시크릿 | macOS Developer ID 서명·공증. 비어 있으면 서명 없이 빌드된다 → **배포 금지** |
| `ANDROID_UPLOAD_KEYSTORE_BASE64`, `ANDROID_UPLOAD_STORE_PASSWORD`, `ANDROID_UPLOAD_KEY_ALIAS`, `ANDROID_UPLOAD_KEY_PASSWORD` | GitHub 시크릿 | Play App Signing의 업로드 키. 없으면 `mobile-release`가 실패한다 |
| `RELAY_URL`, `RC_ANDROID_KEY` | GitHub 변수(vars) | 공개 값 |
| `SESSION_SECRET`, `REVENUECAT_WEBHOOK_AUTH` | `wrangler secret put` | 릴레이 운영값. 로컬은 `services/cloud-relay/.dev.vars` |
| `EXPO_PUBLIC_*` | `.env` (`.env.example` 참고) | 앱 번들에 들어가는 **공개** 값만 |

업데이트 공개키는 `apps/desktop/src-tauri/tauri.conf.json`에 들어 있다. 개인키를 잃으면 이미 설치된 앱은 새 업데이트를 받을 수 없다 → **개인키를 따로 백업한다.**

---

## 2. 클라우드 릴레이 (Cloudflare Workers + D1 + Durable Objects)

구독(Cloud Sync+) 기능에만 필요하다. 없으면 앱은 로컬 기능만으로 동작한다.

1. `wrangler login`
2. `wrangler d1 create orvenic-cu` → 나온 `database_id`를 `services/cloud-relay/wrangler.jsonc`에 넣는다.
3. `vars`의 `PUBLIC_URL`(실제 주소), `GOOGLE_CLIENT_ID`(Google OAuth 클라이언트 ID들, 쉼표 구분)를 채운다.
4. `wrangler secret put SESSION_SECRET` (32바이트 이상 무작위), `wrangler secret put REVENUECAT_WEBHOOK_AUTH`
5. `pnpm --filter @orvenic/cloud-relay migrate:remote` — **처음 한 번.** 이후 마이그레이션은 내용을 읽고 기존 데이터에 영향이 없는지 확인한 뒤 적용한다.
6. `pnpm --filter @orvenic/cloud-relay deploy`
7. `curl https://<주소>/v1/health` → `{"ok":true}`
8. RevenueCat 대시보드 → Webhook: `https://<주소>/v1/webhooks/revenuecat`, Authorization 헤더 = `REVENUECAT_WEBHOOK_AUTH` 값

---

## 3. PC 프로그램 (Tauri)

1. `apps/desktop/src-tauri/tauri.conf.json`과 `apps/desktop/package.json`의 버전을 올린다.
2. 태그: `git tag v1.0.1 && git push origin v1.0.1`
3. `desktop-release`가 GitHub Release **초안**을 만든다(설치 파일 + `latest.json`).
4. 초안을 내려받아 3-1 실기 확인 후 공개한다.

**알아 둘 것**

- **업데이트 주소는 GitHub Releases다.** 레포가 비공개이면 앱이 `latest.json`을 받을 수 없다(인증 필요). 자동 업데이트를 쓰려면 ① 릴리스 전용 공개 레포로 올리거나 ② 레포를 공개로 바꿔야 한다. `tauri.conf.json`의 `plugins.updater.endpoints`를 그 주소로 맞춘다.
- **Windows 서명**: 지금 워크플로는 Windows 코드 서명을 하지 않는다 → 첫 실행 때 SmartScreen 경고가 뜬다. Azure Trusted Signing(월 $9.99) 계정을 만든 뒤 `bundle.windows.signCommand`를 설정한다.
- **Windows 방화벽**: 첫 실행 때 OS가 "개인 네트워크 허용" 창을 띄운다. 거부하면 폰이 PC를 찾지 못한다 → 설정 › Windows 보안 › 방화벽 › 앱 허용에서 `Control Unit`을 켠다.
- macOS는 공증되지 않은 DMG를 배포하지 않는다.

### 3-1. PC 실기 확인

- [ ] 설치 → 실행 → 트레이 아이콘, 로그인 시 자동 실행 켜기/끄기
- [ ] 폰으로 QR 연결(60초 만료, 한 번만 쓰임), PC 재시작 후 자동 재연결
- [ ] Windows: 기본 출력 전환(헤드셋↔스피커). 실패하면 `PC 소리 설정 열기`로 안내되는지
- [ ] macOS: 출력 전환·볼륨·음소거·마이크 음소거
- [ ] 등록한 앱·URL만 실행되는지(등록 안 된 앱은 `not_allowed`)
- [ ] 이전 버전 설치본에서 업데이트 확인 → 서명 검증 후 설치

---

## 4. 모바일 (Expo, iOS·Android)

### 4-1. 한 번만 준비

- **RevenueCat**: 엔타이틀먼트 `pro`, `cloud`. 상품 ID
  `orvenic_pro_lifetime`(비소모성, ₩12,900) → `pro`,
  `orvenic_cloud_monthly`(₩2,900) · `orvenic_cloud_yearly`(₩24,900) → `cloud`.
  공개 SDK 키를 `EXPO_PUBLIC_RC_IOS_KEY` / `EXPO_PUBLIC_RC_ANDROID_KEY`에.
- **AdMob**: 앱 2개(iOS·Android) 등록 → `app.json`의 `react-native-google-mobile-ads` 플러그인 `iosAppId`/`androidAppId`를 실제 ID로 바꾸고, 광고 단위를 `EXPO_PUBLIC_ADMOB_*`에. **지금 값은 Google 테스트 ID다.** UMP(동의) 메시지를 AdMob 콘솔에서 게시해야 유럽 사용자에게 동의 창이 뜬다.
- **Apple 로그인**: App ID `com.orvenic.deskshift`(iOS·macOS 공용)에 Sign in with Apple 켜기. Android용 Services ID(`com.orvenic.deskshift.signin`)와 키를 만들고 반환 URL을 `https://<릴레이>/v1/auth/apple/callback`으로.
- **Google 로그인**: OAuth 클라이언트(웹) 생성, 승인된 리디렉션 `https://<릴레이>/v1/auth/google/callback`.

### 4-2. 빌드

- **Node 22.21.1을 쓴다.** Node 22.23의 zlib 변경으로 Expo 아이콘 생성(`jimp-compact`)이 `Class constructor Inflate cannot be invoked without 'new'`로 실패한다(로컬에서 재현·확인). 워크플로는 22.21.1로 고정돼 있다.
- Android: GitHub › Actions › `mobile-release` › Run → 아티팩트 `android-aab` → Play Console 내부 테스트 트랙에 업로드.
- iOS: 로컬에서 `cd apps/mobile && npx expo prebuild --platform ios && open ios/ControlUnit.xcworkspace` → Signing 팀 선택 → Product › Archive → Organizer에서 업로드.
- 심사 노트: "설정 › 데모 모드를 켜면 실제 PC·조명 없이 모든 화면과 결제 화면(실결제 없음)을 확인할 수 있습니다."

### 4-3. 모바일 실기 확인

- [ ] 로컬 네트워크 권한 허용/거부 각각의 안내(iOS)
- [ ] QR 스캔 연결, PC IP가 바뀐 뒤 mDNS로 다시 찾는지
- [ ] **Hue BLE 전구**: 검색·연결·켜기/끄기·밝기·색. GATT 값은 공개 역공학 자료 기준이라 실제 전구에서 처음 확인한다(`apps/mobile/src/backend.native.ts`).
- [ ] PC가 BLE 조명을 다룰 때 이 폰을 거쳐 동작하는지(앱을 열어 둔 상태)
- [ ] 샌드박스 계정: Pro 구매·복원, 구독·갱신·만료, 로그인 없이 구독 시 안내
- [ ] 무료: 프리셋 3번째에서 요금제 화면, 보상형 광고 시청 후 24시간 3번째 슬롯
- [ ] 광고: 실행 중에는 배너가 안 뜨는지, Pro/Cloud에서는 광고가 없는지, ATT 거부 시 비개인화 광고
- [ ] 투명도 줄이기(접근성)를 켜면 유리 대신 불투명 면, 큰 글자에서 열 수가 줄어드는지
- [ ] 백업 내보내기/가져오기(복호화)가 Hermes에서 동작하는지

---

## 5. PRD 필수 시나리오 6종

자동 테스트: `packages/core/test/scenarios.test.ts` (①~⑥). 손으로는 데모 모드 › `데모 상황 설정`에서 재현한다.

1. 세로·가로 회전 중 실행
2. Mac·Windows 동시 연결, 한 대 절전
3. 스피커 / 연결된 헤드셋 / 미연결 장치
4. Bridge 직접 제어 + 폰 BLE 중계
5. 부분 실패 후 실패 항목만 재시도
6. 실행 후 외부 변경과 되돌리기

---

## 6. 알려진 한계 (v1.0)

- **폰에서 Hue Bridge 조명은 제어하지 않는다.** Bridge는 자체 서명 HTTPS라 Hue 루트 인증서만 믿는 네이티브 모듈이 필요하다. Bridge 조명은 PC 프로그램이 제어하고, 폰에서는 `상태 미확인`으로 보인다.
- 2021년 이전 펌웨어의 Hue Bridge(CLIP v2 미지원)는 지원하지 않는다.
- BLE 중계는 폰 앱이 열려 있을 때만 된다(백그라운드 BLE 미지원).
