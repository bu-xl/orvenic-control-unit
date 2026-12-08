/** 화면이 쓰는 뒷단. 웹 미리보기는 데모(backend.ts), iOS·Android는 실제 기기(backend.native.ts). */
import type { App, ComputerPort, DemoWorld, EntitlementState, KeyValueStore, LightPort } from '@orvenic/core';
import type { Computer, FavoritesBundle, Light, Snapshot } from '@orvenic/protocol';

export type Product = 'pro' | 'cloud_monthly' | 'cloud_yearly';

export interface Billing {
  /** 스토어에서 받은 현지 가격. 스토어에 닿지 못하면 null(구매 버튼을 막는다). */
  prices(): Promise<Record<Product, string> | null>;
  purchase(product: Product): Promise<EntitlementState>;
  restore(): Promise<EntitlementState>;
}

export interface Account {
  provider: 'apple' | 'google' | 'email';
  userId: string;
}

export interface MobileBackend {
  kind: 'demo' | 'device';
  phoneId: string;
  phoneName: string;
  computers: ComputerPort;
  lights: LightPort;
  storage: KeyValueStore;
  seed?: () => Snapshot;
  demo: DemoWorld | null;
  pushFavorites: (computerId: string, bundle: FavoritesBundle, phoneId: string) => Promise<void>;
  /** 스토어를 만든 뒤 한 번 부른다. PC가 보내는 상태 알림을 스토어에 반영한다. 돌려준 함수로 끊는다. */
  attach(store: App): () => void;
  /** PC 프로그램의 QR 내용으로 페어링한다. 실패하면 QrError 또는 HandshakeError. */
  pair(qrText: string): Promise<Computer>;
  unpair(computerId: string): Promise<void>;
  /** 가까운 BLE 조명을 찾는다(약 6초). */
  scanLights(): Promise<Light[]>;
  billing: Billing;
  account: {
    current(): Promise<Account | null>;
    signIn(provider: 'apple' | 'google'): Promise<Account>;
    /** 이메일로 6자리 코드를 보낸다. 서버가 아직 지원하지 않으면 Error('email_unavailable'). */
    emailStart(email: string): Promise<void>;
    /** 코드가 틀리면 Error('bad_code'). */
    emailVerify(email: string, code: string): Promise<Account>;
    signOut(): Promise<void>;
  };
}
