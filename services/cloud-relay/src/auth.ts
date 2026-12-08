import { createRemoteJWKSet, jwtVerify, SignJWT, type JWTVerifyGetKey } from 'jose';
import type { Env } from './index';

export type Provider = 'apple' | 'google';

export interface Claims {
  /** 사용자 id */
  sub: string;
  /** user = 앱 세션, device = 릴레이 접속용 기기 토큰 */
  typ: 'user' | 'device';
  did?: string;
}

/** 제공자의 공개 서명 키. 테스트는 이 객체의 값을 로컬 키로 바꿔 끼운다. */
export const providerKeys: Record<Provider, JWTVerifyGetKey> = {
  apple: createRemoteJWKSet(new URL('https://appleid.apple.com/auth/keys')),
  google: createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs')),
};

const ISSUERS: Record<Provider, string[]> = {
  apple: ['https://appleid.apple.com'],
  google: ['https://accounts.google.com', 'accounts.google.com'],
};

/** 이 서버가 받아들이는 토큰 발급 대상. Apple은 iOS 앱(번들 id)과 브라우저 로그인(서비스 id) 두 가지. */
export function providerAudiences(env: Env, provider: Provider): string[] {
  return (provider === 'apple' ? [env.APPLE_BUNDLE_ID, env.APPLE_SERVICES_ID] : [env.GOOGLE_CLIENT_ID]).filter(Boolean);
}

/**
 * Apple·Google이 서명한 id_token을 검증하고 제공자의 사용자 번호(sub)를 돌려준다.
 * 서명·발급자·대상·만료를 모두 확인하며, 하나라도 틀리면 null.
 */
export async function verifyProviderToken(env: Env, provider: Provider, token: string, nonce?: string): Promise<string | null> {
  const audience = providerAudiences(env, provider);
  if (audience.length === 0) return null;
  try {
    const { payload } = await jwtVerify(token, providerKeys[provider], {
      issuer: ISSUERS[provider],
      audience,
      algorithms: ['RS256', 'ES256'],
    });
    if (nonce !== undefined && payload.nonce !== nonce) return null;
    return typeof payload.sub === 'string' && payload.sub ? payload.sub : null;
  } catch {
    return null;
  }
}

const ISSUER = 'orvenic-cu';
const secretKey = (env: Env) => new TextEncoder().encode(env.SESSION_SECRET);

export async function issueToken(env: Env, claims: Claims, lifetimeMs: number): Promise<string> {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) throw new Error('SESSION_SECRET must be at least 32 characters');
  return new SignJWT({ knd: claims.typ, ...(claims.did ? { did: claims.did } : {}) })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(ISSUER)
    .setSubject(claims.sub)
    .setIssuedAt()
    .setExpirationTime(new Date(Date.now() + lifetimeMs))
    .sign(secretKey(env));
}

export async function verifyToken(env: Env, token: string): Promise<Claims | null> {
  try {
    const { payload } = await jwtVerify(token, secretKey(env), { issuer: ISSUER, algorithms: ['HS256'] });
    if (typeof payload.sub !== 'string' || (payload.knd !== 'user' && payload.knd !== 'device')) return null;
    return { sub: payload.sub, typ: payload.knd, did: typeof payload.did === 'string' ? payload.did : undefined };
  } catch {
    return null;
  }
}
