# ORVENIC Control Unit

폰(iPhone·Galaxy)에서 버튼 하나로 PC의 소리 출력·볼륨·마이크·앱과 조명(Hue Bridge·Hue Bluetooth)을 함께 바꾸는 리모컨.
핵심 기능은 **서버 없이** 같은 Wi-Fi 안에서 동작하고, 로그인·자동 백업·집 밖 실행만 선택형 구독(Cloud Sync+)으로 제공한다.

| 폴더 | 내용 |
|---|---|
| `packages/protocol` | 폰과 PC 사이 통신(OCU1: Ed25519 확인 + X25519 + ChaCha20-Poly1305), 스키마, QR |
| `packages/core` | 화면 공용 로직: 프리셋 실행·부분 실패·재시도·되돌리기, 요금제 한도, 데모 세계, 한/영 문구 |
| `packages/ui-tokens` | 색·간격·배치 규칙, 조명 빛 번짐 계산(`ambientGlow`) |
| `apps/mobile` | Expo(React Native) 앱. 웹 빌드는 데모 모드 |
| `apps/desktop` | Tauri v2 PC 프로그램(Windows·macOS). Rust 허브가 폰 요청을 처리 |
| `services/cloud-relay` | Cloudflare Workers + D1 + Durable Objects: 로그인, 암호화 백업, 종단 암호화 중계, 구독 웹훅 |
| `docs/PRODUCT_PLAN.md` | 기획서(무료/Pro/Cloud Sync+ 범위, 화면, 보안) |
| `docs/RELEASE_RUNBOOK.md` | 키·서명·스토어·실기 확인 절차 |

## 시작

```sh
pnpm install
pnpm dev:preview     # 데스크톱 UI 5183 · 모바일 웹 5184 · 릴레이 8799 를 띄우고 응답 확인
pnpm test            # 전체 테스트 (데스크톱 e2e는 Rust 툴체인 필요)
pnpm build
pnpm dev:desktop     # 실제 Tauri 앱
```

요금제: 무료(프리셋 2개, Windows 1대 + Mac 1대, 배너 광고) · Pro 평생 ₩12,900 · Cloud Sync+ 월 ₩2,900 / 연 ₩24,900.
환경변수는 `.env.example`을 참고한다.
