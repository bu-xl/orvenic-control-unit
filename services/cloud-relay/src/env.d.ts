import type { D1Migration } from '@cloudflare/vitest-plugin';
import type { Env as WorkerEnv } from './index';

declare global {
  namespace Cloudflare {
    interface Env extends WorkerEnv {
      /** 테스트에서만 주입된다 (vitest.config.ts) */
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}
