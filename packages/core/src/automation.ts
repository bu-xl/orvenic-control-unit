import type { AppSignal, Automation } from '@orvenic/protocol';

/** 'HH:MM' → 자정부터 분 */
const minutes = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** 시간대 안인가. from > to면 자정을 넘기는 구간(22:00~02:00). from == to면 하루 종일. */
export function inWindow(window: Automation['window'], now: Date): boolean {
  if (!window) return true;
  const m = now.getHours() * 60 + now.getMinutes();
  const from = minutes(window.from);
  const to = minutes(window.to);
  if (from === to) return true;
  return from < to ? m >= from && m < to : m >= from || m < to;
}

/** 이 PC의 이 앱에서 이 일이 생겼을 때 실행할 자동화(켜져 있고 시간대 안인 것만). */
export function matchAutomations(all: Automation[], computerId: string, appId: string, signal: AppSignal, now: Date): Automation[] {
  return all.filter((a) => a.enabled && a.computerId === computerId && a.appId === appId && a.on === signal && inWindow(a.window, now));
}
