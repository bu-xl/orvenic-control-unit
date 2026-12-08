/**
 * OCU1 — 로컬 네트워크용 인증 암호화 채널.
 *
 *   폰 → PC   hello   { 폰 식별 공개키, 임시 X25519 공개키, 서명 }
 *   PC → 폰   welcome { 임시 X25519 공개키, PC 식별키 서명 }
 *   이후      ChaCha20-Poly1305 프레임 (방향별 키, 순서 카운터 nonce)
 *
 * 첫 페어링(mode=pair)에서는 QR의 nonce를 키 유도에 섞는다. QR을 보지 못한 기기는
 * 같은 키를 만들 수 없어 첫 프레임 복호화에서 걸러진다.
 * 같은 절차를 apps/desktop/src-tauri/src/crypto.rs 가 구현한다. fixtures/handshake-vector.json 으로 맞춘다.
 */
import { chacha20poly1305, xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { ed25519, x25519 } from '@noble/curves/ed25519.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { scrypt } from '@noble/hashes/scrypt.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes, hexToBytes, randomBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import type { EntitlementProof, Tier } from './schema';

export { bytesToHex, hexToBytes, randomBytes };

const AAD = utf8ToBytes('OCU1');
const ZERO32 = new Uint8Array(32);

export class HandshakeError extends Error {
  constructor(public code: 'bad_signature' | 'unknown_phone' | 'pairing_closed' | 'wrong_device' | 'malformed') {
    super(`handshake: ${code}`);
  }
}

export interface Identity {
  secret: Uint8Array;
  public: Uint8Array;
}

export function newIdentity(secret: Uint8Array = ed25519.utils.randomSecretKey()): Identity {
  return { secret, public: ed25519.getPublicKey(secret) };
}

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

// ── 세션 ────────────────────────────────────────────────────────────────

/** 방향별 키와 순서 카운터를 가진 암호화 세션. 프레임을 건너뛰거나 다시 보내면 복호화가 실패한다. */
export class Session {
  private sendCount = 0n;
  private recvCount = 0n;
  constructor(
    private sendKey: Uint8Array,
    private recvKey: Uint8Array,
  ) {}

  private static nonce(counter: bigint): Uint8Array {
    const n = new Uint8Array(12);
    new DataView(n.buffer).setBigUint64(4, counter);
    return n;
  }

  seal(plaintext: Uint8Array): Uint8Array {
    return chacha20poly1305(this.sendKey, Session.nonce(this.sendCount++), AAD).encrypt(plaintext);
  }

  /** 실패하면 throw. 실패한 프레임은 카운터를 올리지 않는다. */
  open(ciphertext: Uint8Array): Uint8Array {
    const plain = chacha20poly1305(this.recvKey, Session.nonce(this.recvCount), AAD).decrypt(ciphertext);
    this.recvCount++;
    return plain;
  }
}

export interface HelloMsg {
  t: 'hello';
  v: 1;
  mode: 'pair' | 'resume';
  phoneId: string;
  phoneName: string;
  idPub: string;
  eph: string;
  sig: string;
}

export interface WelcomeMsg {
  t: 'welcome';
  deviceId: string;
  eph: string;
  sig: string;
}

function helloTranscript(eph: Uint8Array, deviceId: string): Uint8Array {
  return concatBytes(utf8ToBytes('OCU1/hello'), eph, utf8ToBytes(deviceId));
}

function welcomeTranscript(serverEph: Uint8Array, clientEph: Uint8Array): Uint8Array {
  return concatBytes(utf8ToBytes('OCU1/welcome'), serverEph, clientEph);
}

export function deriveKeys(p: {
  shared: Uint8Array;
  psk: Uint8Array | undefined;
  clientEph: Uint8Array;
  serverEph: Uint8Array;
  clientIdPub: Uint8Array;
  serverIdPub: Uint8Array;
}): { c2s: Uint8Array; s2c: Uint8Array } {
  const salt = sha256(concatBytes(p.clientEph, p.serverEph, p.clientIdPub, p.serverIdPub));
  const okm = hkdf(sha256, concatBytes(p.shared, p.psk ?? ZERO32), salt, utf8ToBytes('OCU1/session'), 64);
  return { c2s: okm.slice(0, 32), s2c: okm.slice(32, 64) };
}

export interface ClientHello {
  msg: HelloMsg;
  ephSecret: Uint8Array;
}

export function clientHello(o: {
  identity: Identity;
  phoneId: string;
  phoneName: string;
  deviceId: string;
  mode: 'pair' | 'resume';
  ephSecret?: Uint8Array;
}): ClientHello {
  const ephSecret = o.ephSecret ?? x25519.utils.randomSecretKey();
  const eph = x25519.getPublicKey(ephSecret);
  return {
    ephSecret,
    msg: {
      t: 'hello',
      v: 1,
      mode: o.mode,
      phoneId: o.phoneId,
      phoneName: o.phoneName,
      idPub: bytesToHex(o.identity.public),
      eph: bytesToHex(eph),
      sig: bytesToHex(ed25519.sign(helloTranscript(eph, o.deviceId), o.identity.secret)),
    },
  };
}

/** welcome의 서명을 기대한 PC 공개키(QR 또는 저장값)로 검증하고 세션을 만든다. */
export function clientFinish(o: {
  hello: ClientHello;
  identity: Identity;
  welcome: WelcomeMsg;
  deviceId: string;
  serverPub: string;
  pairingNonce?: Uint8Array;
}): Session {
  if (o.welcome.deviceId !== o.deviceId) throw new HandshakeError('wrong_device');
  let serverEph: Uint8Array, sig: Uint8Array, serverPub: Uint8Array;
  try {
    serverEph = hexToBytes(o.welcome.eph);
    sig = hexToBytes(o.welcome.sig);
    serverPub = hexToBytes(o.serverPub);
  } catch {
    throw new HandshakeError('malformed');
  }
  const clientEph = hexToBytes(o.hello.msg.eph);
  if (!safeVerify(sig, welcomeTranscript(serverEph, clientEph), serverPub)) throw new HandshakeError('bad_signature');
  const keys = deriveKeys({
    shared: x25519.getSharedSecret(o.hello.ephSecret, serverEph),
    psk: o.pairingNonce,
    clientEph,
    serverEph,
    clientIdPub: o.identity.public,
    serverIdPub: serverPub,
  });
  return new Session(keys.c2s, keys.s2c);
}

export interface ServerAccept {
  welcome: WelcomeMsg;
  session: Session;
  phone: { id: string; name: string; pubkey: string };
  mode: 'pair' | 'resume';
}

/**
 * PC 쪽 처리. resume은 등록된 폰만, pair는 유효한 QR nonce가 있을 때만 받는다.
 * pair 모드의 폰은 첫 프레임 복호화에 성공한 뒤에 등록해야 한다(호출자 책임).
 */
export function serverAccept(o: {
  identity: Identity;
  deviceId: string;
  hello: HelloMsg;
  lookupPhone: (phoneId: string) => string | undefined;
  pairingNonce: Uint8Array | undefined;
  ephSecret?: Uint8Array;
}): ServerAccept {
  let clientEph: Uint8Array, clientIdPub: Uint8Array, sig: Uint8Array;
  try {
    clientEph = hexToBytes(o.hello.eph);
    clientIdPub = hexToBytes(o.hello.idPub);
    sig = hexToBytes(o.hello.sig);
  } catch {
    throw new HandshakeError('malformed');
  }
  if (clientEph.length !== 32 || clientIdPub.length !== 32) throw new HandshakeError('malformed');
  if (!safeVerify(sig, helloTranscript(clientEph, o.deviceId), clientIdPub)) throw new HandshakeError('bad_signature');

  let psk: Uint8Array | undefined;
  if (o.hello.mode === 'resume') {
    if (o.lookupPhone(o.hello.phoneId) !== o.hello.idPub) throw new HandshakeError('unknown_phone');
  } else {
    if (!o.pairingNonce) throw new HandshakeError('pairing_closed');
    psk = o.pairingNonce;
  }

  const ephSecret = o.ephSecret ?? x25519.utils.randomSecretKey();
  const serverEph = x25519.getPublicKey(ephSecret);
  const keys = deriveKeys({
    shared: x25519.getSharedSecret(ephSecret, clientEph),
    psk,
    clientEph,
    serverEph,
    clientIdPub,
    serverIdPub: o.identity.public,
  });
  return {
    welcome: {
      t: 'welcome',
      deviceId: o.deviceId,
      eph: bytesToHex(serverEph),
      sig: bytesToHex(ed25519.sign(welcomeTranscript(serverEph, clientEph), o.identity.secret)),
    },
    session: new Session(keys.s2c, keys.c2s),
    phone: { id: o.hello.phoneId, name: o.hello.phoneName, pubkey: o.hello.idPub },
    mode: o.hello.mode,
  };
}

function safeVerify(sig: Uint8Array, msg: Uint8Array, pub: Uint8Array): boolean {
  try {
    return ed25519.verify(sig, msg, pub);
  } catch {
    return false;
  }
}

// ── 요금제 증명 ──────────────────────────────────────────────────────────

function proofBytes(p: Omit<EntitlementProof, 'sig'>): Uint8Array {
  return utf8ToBytes(`OCU1/entitlement|${p.tier}|${p.phoneId}|${p.issuedAt}|${p.expiresAt}`);
}

export function signProof(identity: Identity, p: Omit<EntitlementProof, 'sig'>): EntitlementProof {
  return { ...p, sig: bytesToHex(ed25519.sign(proofBytes(p), identity.secret)) };
}

/** 서명이 맞고 만료 전이면 요금제를, 아니면 null을 돌려준다. */
export function verifyProof(proof: EntitlementProof, phonePub: string, now: number): Tier | null {
  if (now >= proof.expiresAt) return null;
  let ok = false;
  try {
    ok = safeVerify(hexToBytes(proof.sig), proofBytes(proof), hexToBytes(phonePub));
  } catch {
    return null;
  }
  return ok ? proof.tier : null;
}

// ── 백업 암호화 ──────────────────────────────────────────────────────────

/** XChaCha20-Poly1305. 출력 = base64(nonce 24바이트 ‖ 암호문). 서버는 이 값만 본다. */
export function sealBlob(key: Uint8Array, plaintext: string): string {
  const nonce = randomBytes(24);
  return toBase64(concatBytes(nonce, xchacha20poly1305(key, nonce).encrypt(utf8ToBytes(plaintext))));
}

export function openBlob(key: Uint8Array, blob: string): string {
  const raw = fromBase64(blob);
  return new TextDecoder().decode(xchacha20poly1305(key, raw.subarray(0, 24)).decrypt(raw.subarray(24)));
}

/** 수동 백업 파일용. 사용자가 정한 암호에서 키를 만든다. */
export function keyFromPassphrase(passphrase: string, salt: Uint8Array): Uint8Array {
  return scrypt(passphrase.normalize('NFKC'), salt, { N: 2 ** 15, r: 8, p: 1, dkLen: 32 });
}

const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford: I·L·O·U 없음

/** 32바이트 동기화 키 ↔ 사람이 옮겨 적는 복구 코드 (4자씩 13묶음) */
export function toRecoveryCode(key: Uint8Array): string {
  let bits = 0n;
  for (const b of key) bits = (bits << 8n) | BigInt(b);
  bits <<= 4n; // 256비트 → 260비트(52자)
  let out = '';
  for (let i = 51; i >= 0; i--) out += B32[Number((bits >> BigInt(i * 5)) & 31n)];
  return out.match(/.{4}/g)!.join('-');
}

export function fromRecoveryCode(code: string): Uint8Array {
  const clean = code.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  if (clean.length !== 52) throw new Error('recovery code: length');
  let bits = 0n;
  for (const ch of clean) {
    const v = B32.indexOf(ch);
    if (v < 0) throw new Error('recovery code: character');
    bits = (bits << 5n) | BigInt(v);
  }
  bits >>= 4n;
  const out = new Uint8Array(32);
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(bits & 255n);
    bits >>= 8n;
  }
  return out;
}
