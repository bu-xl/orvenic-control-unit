/** 웹 미리보기와 데모 모드: 가상의 집(DemoWorld)으로 모든 화면을 눌러 볼 수 있다. 실제로 결제·로그인되지 않는다. */
import { DEMO, DemoWorld, memoryStore, NO_ENTITLEMENT, type EntitlementState } from '@orvenic/core';
import { QrError, type Computer, type Locale } from '@orvenic/protocol';
import type { MobileBackend, Product } from './types';

export type { MobileBackend } from './types';

const DAY = 86_400_000;

export function demoBackend(locale: Locale): MobileBackend {
  const world = new DemoWorld({ latencyMs: 260, locale });
  const granted = (product: Product): EntitlementState => ({
    ...NO_ENTITLEMENT,
    lifetime: product === 'pro',
    subscription: product === 'pro' ? null : { expiresAt: Date.now() + (product === 'cloud_yearly' ? 365 : 30) * DAY },
    verifiedAt: Date.now(),
  });
  return {
    kind: 'demo',
    phoneId: DEMO.phone,
    phoneName: locale === 'ko' ? '내 iPhone' : 'My iPhone',
    computers: world.computerPort(),
    lights: world.lightPort('mobile'),
    storage: memoryStore(),
    seed: () => world.seed(locale),
    demo: world,
    pushFavorites: async () => {},
    attach: (store) => world.onChange(() => void store.refreshAll()),
    pair: async (): Promise<Computer> => {
      // 데모에는 실제 PC가 없다. 연결 화면의 '데모 컴퓨터 연결'은 시드에 있는 PC를 다시 쓴다.
      throw new QrError('invalid');
    },
    unpair: async () => {},
    scanLights: async () => [],
    billing: {
      prices: async () => ({ pro: '₩12,900', cloud_monthly: '₩2,900', cloud_yearly: '₩24,900' }),
      purchase: async (product) => granted(product),
      restore: async () => NO_ENTITLEMENT,
    },
    account: {
      current: async () => null,
      signIn: async (provider) => ({ provider, userId: 'demo-user' }),
      signOut: async () => {},
    },
  };
}

export const createBackend = async (locale: Locale): Promise<MobileBackend> => demoBackend(locale);
