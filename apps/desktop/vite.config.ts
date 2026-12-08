import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  // Tauri가 이 주소를 연다 (src-tauri/tauri.conf.json의 devUrl과 같아야 한다)
  server: { port: 5183, strictPort: true },
  build: { target: 'es2022', outDir: 'dist' },
  test: {
    include: ['test/**/*.test.ts'],
    // 첫 실행 때는 Rust 예제를 컴파일하느라 오래 걸린다.
    testTimeout: 600_000,
    hookTimeout: 600_000,
  },
});
