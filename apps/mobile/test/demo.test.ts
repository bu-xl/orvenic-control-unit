import { describe, expect, it } from 'vitest';
import { App } from '@orvenic/core';
import { demoBackend } from '../src/demo';

/** 웹 미리보기(데모)가 화면과 같은 방식으로 스토어를 만들고, 무료 한도와 프리셋 실행이 동작하는지 본다. */
describe('mobile demo backend', () => {
  it('runs a preset and lets free users create more presets (limit off for now)', async () => {
    const backend = demoBackend('ko');
    const app = new App({
      surface: 'mobile',
      computers: backend.computers,
      lights: backend.lights,
      storage: backend.storage,
      defaultLocale: 'ko',
      seed: backend.seed,
      pushFavorites: backend.pushFavorites,
      phoneId: backend.phoneId,
    });
    await app.init();
    const detach = backend.attach(app);

    const run = await app.runPreset('p-game');
    expect(run?.items.length).toBeGreaterThan(0);
    expect(app.getState().data.runs[0]?.status).not.toBe('running');

    // 프리셋 개수 제한을 꺼 둬서(PRESET_LIMIT_ENABLED=false) 무료도 새 프리셋을 만들 수 있다.
    expect(app.startDraft()).toEqual({ ok: true });

    // 데모 결제(Pro) 뒤에는 열린다.
    app.setEntitlement(await backend.billing.purchase('pro'));
    expect(app.startDraft().ok).toBe(true);
    detach();
  });
});

/** 웹(backend.ts)과 iOS·Android(backend.native.ts)는 같은 이름으로 불린다. 한쪽에만 있는 내보내기는 기기에서만 터진다. */
describe('platform backend files', () => {
  it('export the same names', async () => {
    const { readFileSync } = await import('node:fs');
    const names = (file: string) =>
      [...readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8').matchAll(/^export (?:async function|function|const|class) (\w+)|^export (?:type )?\{([^}]+)\}/gm)]
        .flatMap((m) => (m[1] ? [m[1]] : (m[2] ?? '').split(',').map((s) => s.trim().replace(/^type /, ''))))
        .sort();
    expect(names('backend.native.ts')).toEqual(names('backend.ts'));
  });
});
