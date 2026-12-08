#!/usr/bin/env node
/**
 * 미리보기 세 개를 함께 띄우고, 각 주소가 실제로 응답할 때까지 확인한다.
 *   데스크톱 UI(데모)   http://localhost:5183
 *   모바일 웹(데모)     http://localhost:5184
 *   클라우드 릴레이     http://localhost:8799/v1/health
 * `--check`: 셋 다 응답하는지 확인한 뒤 모두 끄고 종료한다(실패하면 종료 코드 1).
 */
import { spawn } from 'node:child_process';

const check = process.argv.includes('--check');
const TIMEOUT_MS = 180_000;

const services = [
  { name: '데스크톱 UI', cmd: ['pnpm', '--filter', '@orvenic/desktop', 'dev:ui'], url: 'http://localhost:5183/' },
  { name: '모바일 웹', cmd: ['pnpm', '--filter', '@orvenic/mobile', 'web'], url: 'http://localhost:5184/' },
  {
    name: '클라우드 릴레이',
    // 로컬 D1에 스키마를 먼저 적용한다(로컬 파일만 바뀐다).
    cmd: ['sh', '-c', 'pnpm --filter @orvenic/cloud-relay migrate:local && pnpm --filter @orvenic/cloud-relay dev --port 8799'],
    url: 'http://localhost:8799/v1/health',
  },
];

const children = [];
const logs = new Map();
const stopAll = () => {
  for (const child of children) {
    if (child.exitCode !== null) continue;
    // 자식이 만든 하위 프로세스(vite, metro, workerd)까지 끈다.
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      child.kill('SIGTERM');
    }
  }
};
process.on('SIGINT', () => {
  stopAll();
  process.exit(130);
});

for (const s of services) {
  const [bin, ...args] = s.cmd;
  const child = spawn(bin, args, { env: { ...process.env, CI: '1', BROWSER: 'none' }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  logs.set(s.name, []);
  const keep = (chunk) => {
    const lines = logs.get(s.name);
    lines.push(...String(chunk).split('\n').filter(Boolean));
    if (lines.length > 40) lines.splice(0, lines.length - 40);
  };
  child.stdout.on('data', keep);
  child.stderr.on('data', keep);
  children.push(child);
}

async function waitFor(url) {
  const until = Date.now() + TIMEOUT_MS;
  while (Date.now() < until) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (res.ok) return res.status;
    } catch {
      // 아직 뜨는 중
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return null;
}

const results = await Promise.all(services.map(async (s) => ({ ...s, status: await waitFor(s.url) })));
let failed = false;
for (const r of results) {
  console.log(`${r.status ? 'OK  ' : 'FAIL'}  ${r.name.padEnd(10)} ${r.url}${r.status ? `  (${r.status})` : ''}`);
  if (!r.status) {
    failed = true;
    console.log(logs.get(r.name).slice(-15).map((l) => `      ${l}`).join('\n'));
  }
}

if (check || failed) {
  stopAll();
  process.exit(failed ? 1 : 0);
}
console.log('\n모두 실행 중입니다. Ctrl+C로 끕니다.');
