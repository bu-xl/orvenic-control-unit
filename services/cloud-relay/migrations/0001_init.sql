-- ORVENIC Control Unit cloud-relay 초기 스키마. 시각은 모두 epoch ms.
-- 서버가 보관하는 것: 계정 식별자, 기기 공개키, 구독 상태, 암호문. 이메일·이름은 저장하지 않는다.

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK (provider IN ('apple', 'google')),
  sub TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (provider, sub)
);

CREATE TABLE devices (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('ios', 'android', 'windows', 'macos')),
  pubkey TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER,
  PRIMARY KEY (user_id, id)
);

CREATE TABLE entitlements (
  user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  pro INTEGER NOT NULL DEFAULT 0,
  cloud_expires_at INTEGER NOT NULL DEFAULT 0,
  -- 마지막으로 반영한 결제 이벤트의 발생 시각. 순서가 뒤바뀐 웹훅을 무시하는 데 쓴다.
  updated_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE backups (
  user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  blob TEXT NOT NULL,
  device_id TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 같은 웹훅을 두 번 받아도 한 번만 처리하기 위한 기록
CREATE TABLE webhook_events (
  id TEXT PRIMARY KEY,
  received_at INTEGER NOT NULL
);

-- 브라우저 로그인 진행 상태(kind='state', value=nonce)와 1회용 교환 코드(kind='code', value=user_id)
CREATE TABLE login_states (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('state', 'code')),
  provider TEXT NOT NULL,
  value TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
