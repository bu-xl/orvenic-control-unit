import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig(async () => ({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: {
        bindings: {
          // 테스트 전용 값. 실제 비밀 값이 아니다.
          SESSION_SECRET: 'test-session-secret-not-a-real-one-0123456789',
          REVENUECAT_WEBHOOK_AUTH: 'test-webhook-auth',
          GOOGLE_CLIENT_ID: 'test-google-client',
          TEST_MIGRATIONS: await readD1Migrations('./migrations'),
        },
      },
    }),
  ],
}));
