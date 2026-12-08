import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ItemStatus } from '@orvenic/protocol';
import { describe, expect, it } from 'vitest';
import { brand, findStyleViolations, layoutFor, statusTone, tone } from '../src';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

function sourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (['node_modules', 'dist', 'target', 'gen', 'ios', 'android', '.expo'].includes(name)) return [];
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(tsx?|css)$/.test(name) ? [path] : [];
  });
}

describe('토큰', () => {
  it('액센트는 Signal Amber 하나이고 모든 실행 상태에 색 톤이 있다', () => {
    expect(brand.accent).toBe('#F59E0B');
    for (const status of ItemStatus.options) expect(tone[statusTone[status]]).toMatch(/^#[0-9A-F]{6}$/);
    expect(statusTone.done).toBe('ok');
    expect(statusTone.disconnected).toBe('err');
    expect(statusTone.sent_unverified).toBe('warn');
  });
});

describe('반응형 배치', () => {
  it('방향이 아니라 창 폭과 글자 크기로 열 수를 정한다', () => {
    expect(layoutFor(393, 852)).toEqual({ columns: 2, rail: false, twoPane: false }); // iPhone 세로
    expect(layoutFor(320, 568)).toMatchObject({ columns: 1, rail: false }); // 좁은 화면
    expect(layoutFor(393, 852, 1.5)).toMatchObject({ columns: 1 }); // 글자를 키움
    expect(layoutFor(852, 393)).toEqual({ columns: 4, rail: true, twoPane: true }); // iPhone 가로
    expect(layoutFor(780, 360)).toMatchObject({ columns: 4, rail: true, twoPane: false }); // Galaxy S22 가로
    expect(layoutFor(852, 393, 1.8)).toMatchObject({ rail: false, columns: 2 }); // 가로지만 글자가 커서 레일을 접음
    expect(layoutFor(600, 600).rail).toBe(false); // 정사각 창(폴더블·분할 화면)
  });
});

describe('디자인 규칙 검사기', () => {
  it('유색 캡슐 배지를 잡아낸다', () => {
    const css = `.badge { border-radius: 999px; background: rgba(52, 211, 153, 0.16); border: 1px solid rgba(52,211,153,.4); }`;
    const softVar = `.state { border-radius: 9999px; background: var(--status-warn-soft); }`;
    const rn = `const s = { badge: { borderRadius: 999, backgroundColor: tone.ok + '28', borderWidth: 1 } };`;
    const tw = `<span className="rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2">완료</span>`;
    for (const sample of [css, softVar, rn, tw]) {
      expect(findStyleViolations(sample).map((v) => v.rule)).toContain('colored_pill_badge');
    }
  });

  it('중립 유리 캡슐, 무채색 칩, 점+문구는 통과시킨다', () => {
    const ok = [
      `.tabbar { border-radius: 999px; background: rgba(255,255,255,0.12); border: 1px solid rgba(255,255,255,0.24); }`,
      `.chip { border-radius: 6px; background: rgba(255,255,255,0.08); }`,
      `.dot { width: 6px; height: 6px; border-radius: 50%; background: var(--status-ok); }`,
      `const s = { dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: tone.ok }, row: { flexDirection: 'row' } };`,
      `.cta { border-radius: 999px; background: #F59E0B; color: #181002; }`,
    ];
    for (const sample of ok) expect(findStyleViolations(sample)).toEqual([]);
  });

  it('보라 계열 색과 이모지 아이콘을 잡아낸다', () => {
    expect(findStyleViolations(`.hero { background: linear-gradient(#8B5CF6, #38BDF8); }`)[0]?.rule).toBe('purple');
    expect(findStyleViolations(`<Text>🎮 게임 시작</Text>`)[0]?.rule).toBe('emoji');
    expect(findStyleViolations(`<Text>● 완료 · © ORVENIC</Text>`)).toEqual([]);
  });
});

describe('앱 소스 검사', () => {
  for (const app of ['apps/mobile', 'apps/desktop/src']) {
    it(`${app} 에 금지된 배지·보라색·이모지가 없다`, () => {
      const files = sourceFiles(join(root, app));
      const violations = files.flatMap((file) =>
        findStyleViolations(readFileSync(file, 'utf8')).map((v) => `${relative(root, file)}: ${v.rule} — ${v.excerpt}`),
      );
      expect(violations).toEqual([]);
      // 앱 폴더가 생긴 뒤에는 실제로 파일을 읽었는지도 확인한다(빈 검사 통과 방지).
      if (existsSync(join(root, app))) expect(files.length).toBeGreaterThan(0);
    });
  }
});
