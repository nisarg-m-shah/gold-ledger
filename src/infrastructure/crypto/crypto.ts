import type { LedgerEvent } from '../../domain/types';

/*
 * Crypto design (all primitives from the platform Web Crypto API; nothing homemade):
 *  - One random 256-bit dataset key (DEK) per book. Events are sealed with AES-GCM, random 96-bit nonce each.
 *  - AAD binds protocol version, dataset id, event id and key version, so ciphertext can't be swapped between
 *    events or datasets without detection.
 *  - The DEK is wrapped (AES-GCM) under a key stretched from the owner's PASSPHRASE with PBKDF2-SHA256.
 *    The passphrase is never stored. Only the wrapped key goes to the cloud.
 *  - A second phone gets the DEK either by typing the passphrase or by scanning a QR shown on the first phone.
 *  - On a device the DEK is kept as a non-extractable CryptoKey, so normal use never asks for the passphrase.
 */

const te = new TextEncoder();
const td = new TextDecoder();
const PROTOCOL = 1;

export class IntegrityError extends Error {}
export class WrongPassphraseError extends Error {
  constructor() {
    super('That passphrase does not match this book.');
  }
}

export function b64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function unb64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export const randomBytes = (n: number) => crypto.getRandomValues(new Uint8Array(n));

// ---- Passphrase ----
// The owner chooses a passphrase. It is stretched with PBKDF2-SHA256 (platform Web Crypto, deliberately slow) and
// used only to wrap the dataset key. A weak passphrase is the weak point (anyone holding the encrypted cloud data can
// guess offline), so a minimum strength is enforced at creation time.
export const PBKDF2_ITERATIONS = 600_000;

const COMMON = ['password', 'passw0rd', '123456', 'qwerty', 'letmein', 'welcome', 'iloveyou', 'goldgold', 'abcdef', '111111', '000000'];
export interface Strength { ok: boolean; score: 0 | 1 | 2 | 3 | 4; hint: string }
export function checkPassphrase(p: string): Strength {
  const n = p.normalize('NFKC');
  if (n.length < 12) return { ok: false, score: n.length < 6 ? 0 : 1, hint: `Use at least 12 characters (${n.length} so far). A few random words works well.` };
  const lower = n.toLowerCase();
  if (COMMON.some((c) => lower.includes(c))) return { ok: false, score: 1, hint: 'That contains a very common password. Pick something less guessable.' };
  if (new Set(n).size < 6) return { ok: false, score: 1, hint: 'Too repetitive.' };
  if (/^\d+$/.test(n)) return { ok: false, score: 1, hint: 'Numbers only is too easy to guess. Add words.' };
  const words = n.split(/[\s\-_.]+/).filter(Boolean).length;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(n)).length;
  const score = (n.length >= 20 || words >= 4 ? 4 : n.length >= 16 || classes >= 3 ? 3 : 2) as 2 | 3 | 4;
  return { ok: true, score, hint: score >= 3 ? 'Good.' : 'Acceptable. Longer is safer.' };
}

// ---- Dataset key ----
export interface WrappedKey {
  v: number;
  kv: number;
  kdf: 'pbkdf2-sha256';
  iter: number;
  salt: string;
  n: string;
  c: string;
}

export const newDatasetKeyBytes = () => randomBytes(32);
export const importDek = (raw: Uint8Array, extractable = false) =>
  crypto.subtle.importKey('raw', raw as BufferSource, 'AES-GCM', extractable, ['encrypt', 'decrypt']);

async function wrappingKey(passphrase: string, salt: Uint8Array, iter: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', te.encode(passphrase.normalize('NFKC')) as BufferSource, 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: iter },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}
const wrapAad = (datasetId: string, kv: number) => te.encode(`wrap|v${PROTOCOL}|${datasetId}|${kv}`);

export async function wrapDek(dekRaw: Uint8Array, passphrase: string, datasetId: string, kv = 1, iter = PBKDF2_ITERATIONS): Promise<WrappedKey> {
  const salt = randomBytes(16);
  const nonce = randomBytes(12);
  const k = await wrappingKey(passphrase, salt, iter);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce as BufferSource, additionalData: wrapAad(datasetId, kv) as BufferSource }, k, dekRaw as BufferSource);
  return { v: PROTOCOL, kv, kdf: 'pbkdf2-sha256', iter, salt: b64(salt), n: b64(nonce), c: b64(new Uint8Array(ct)) };
}

export async function unwrapDek(w: WrappedKey, passphrase: string, datasetId: string): Promise<Uint8Array> {
  if (w.kdf !== 'pbkdf2-sha256' || !(w.iter >= 100_000 && w.iter <= 5_000_000)) throw new IntegrityError('Unsupported key format.');
  const k = await wrappingKey(passphrase, unb64(w.salt), w.iter);
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(w.n) as BufferSource, additionalData: wrapAad(datasetId, w.kv) as BufferSource }, k, unb64(w.c) as BufferSource);
    return new Uint8Array(pt);
  } catch {
    throw new WrongPassphraseError();
  }
}

// ---- Pairing (QR) payload: carries the dataset key from phone 1 to phone 2 ----
const PAIR_PREFIX = 'GLP1';
export function encodePairing(datasetId: string, dekRaw: Uint8Array): string {
  return `${PAIR_PREFIX}.${datasetId}.${b64(dekRaw)}`;
}
export function decodePairing(text: string): { datasetId: string; dekRaw: Uint8Array } {
  const [prefix, datasetId, key] = text.trim().split('.');
  if (prefix !== PAIR_PREFIX || !datasetId || !key) throw new Error('That is not a Gold Ledger pairing code.');
  const dekRaw = unb64(key);
  if (dekRaw.length !== 32) throw new Error('That pairing code is damaged.');
  return { datasetId, dekRaw };
}

// ---- Event envelopes ----
export interface Envelope {
  v: number;
  kv: number;
  id: string;
  n: string; // nonce
  c: string; // ciphertext (includes GCM tag)
}
const evAad = (datasetId: string, id: string, kv: number) => te.encode(`ev|v${PROTOCOL}|${datasetId}|${id}|${kv}`);

export async function encryptEvent(dek: CryptoKey, datasetId: string, event: LedgerEvent, kv = 1): Promise<Envelope> {
  const nonce = randomBytes(12);
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce as BufferSource, additionalData: evAad(datasetId, event.id, kv) as BufferSource },
    dek,
    te.encode(JSON.stringify(event)) as BufferSource,
  );
  return { v: PROTOCOL, kv, id: event.id, n: b64(nonce), c: b64(new Uint8Array(ct)) };
}

export async function decryptEvent(dek: CryptoKey, datasetId: string, env: Envelope): Promise<unknown> {
  if (env.v !== PROTOCOL) throw new IntegrityError(`Unsupported protocol version ${env.v}`);
  let pt: ArrayBuffer;
  try {
    pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(env.n) as BufferSource, additionalData: evAad(datasetId, env.id, env.kv) as BufferSource }, dek, unb64(env.c) as BufferSource);
  } catch {
    throw new IntegrityError('Event failed authenticated decryption (wrong key, or data was altered).');
  }
  const obj = JSON.parse(td.decode(pt));
  if (obj?.id !== env.id) throw new IntegrityError('Event id does not match its envelope.');
  return obj;
}

// ---- Small sealed JSON blobs (backup manifest) ----
export async function sealJson(dek: CryptoKey, aad: string, obj: unknown): Promise<{ n: string; c: string }> {
  const nonce = randomBytes(12);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce as BufferSource, additionalData: te.encode(aad) as BufferSource }, dek, te.encode(JSON.stringify(obj)) as BufferSource);
  return { n: b64(nonce), c: b64(new Uint8Array(ct)) };
}
export async function openJson<T>(dek: CryptoKey, aad: string, s: { n: string; c: string }): Promise<T> {
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(s.n) as BufferSource, additionalData: te.encode(aad) as BufferSource }, dek, unb64(s.c) as BufferSource);
    return JSON.parse(td.decode(pt)) as T;
  } catch {
    throw new IntegrityError('Sealed data failed authenticated decryption.');
  }
}

export async function sha256Hex(s: string): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', te.encode(s) as BufferSource);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
