/**
 * 웹 미리보기의 뒷단: 항상 데모다. iOS·Android는 같은 이름의 backend.native.ts 가 대신 쓰인다(Metro 플랫폼 확장자).
 * 두 파일에 모두 있어야 하는 것만 여기에 둔다. 데모는 ./demo 에서 직접 가져온다.
 */
import type { Locale } from '@orvenic/protocol';
import { demoBackend } from './demo';
import type { MobileBackend } from './types';

export type { MobileBackend } from './types';

export const createBackend = async (locale: Locale): Promise<MobileBackend> => demoBackend(locale);
