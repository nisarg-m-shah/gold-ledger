import { getMeta, setMeta, wipeLocal, type GoldDb } from '../infrastructure/local/db';
import {
  b64, unb64, sha256Hex, sealJson, openJson, checkPassphrase, importDek, newDatasetKeyBytes, unwrapDek, wrapDek, type WrappedKey,
} from '../infrastructure/crypto/crypto';
import type { Transport, DatasetRecord } from '../infrastructure/sync/transport';

export interface Session {
  dek: CryptoKey;
  datasetId: string;
  deviceId: string;
  wrapped: WrappedKey;
  recoveryKey?: WrappedKey;
  ownerUid?: string;
}

export async function loadSession(db: GoldDb): Promise<Session | null> {
  const [datasetId, deviceId, dek, wrapped] = await Promise.all([
    getMeta<string>(db.appMeta, 'datasetId'),
    getMeta<string>(db.appMeta, 'deviceId'),
    getMeta<CryptoKey>(db.keyMetadata, 'dek'),
    getMeta<WrappedKey>(db.keyMetadata, 'wrapped'),
  ]);
  if (!datasetId || !deviceId || !dek || !wrapped) return null;
  const recoveryKey = await getMeta<WrappedKey>(db.keyMetadata, 'recoveryKey');
  const ownerUid = await getMeta<string>(db.appMeta, 'ownerUid');
  return { dek, datasetId, deviceId, wrapped, recoveryKey, ownerUid };
}

type SessionInput = { datasetId: string; dekRaw: Uint8Array; wrapped: WrappedKey; deviceId?: string; recoveryKey?: WrappedKey; ownerUid?: string };
/** Perform all Web Crypto work before opening an IndexedDB write transaction. */
export async function prepareSession(s: SessionInput, offlineReady: boolean) {
  const dek = await importDek(s.dekRaw, false);
  const deviceKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const sealed = await sealJson(deviceKey, `device-key|${s.datasetId}`, b64(s.dekRaw));
  return { datasetId:s.datasetId, wrapped:s.wrapped, recoveryKey:s.recoveryKey, ownerUid:s.ownerUid, deviceId:s.deviceId ?? crypto.randomUUID(), offlineReady, dek, deviceKey, sealed };
}
/** Must run inside the caller's IndexedDB write transaction; no async crypto here. */
export async function persistSession(db: GoldDb, s: Awaited<ReturnType<typeof prepareSession>>) {
  await setMeta(db.keyMetadata, 'dek', s.dek);
  await setMeta(db.keyMetadata, 'wrapped', s.wrapped);
  await setMeta(db.keyMetadata, 'deviceKey', s.deviceKey);
  await setMeta(db.keyMetadata, 'sealedDek', s.sealed);
  if (s.recoveryKey) await setMeta(db.keyMetadata, 'recoveryKey', s.recoveryKey);
  else await db.keyMetadata.delete('recoveryKey');
  if (s.ownerUid) await setMeta(db.appMeta, 'ownerUid', s.ownerUid);
  else await db.appMeta.delete('ownerUid');
  await setMeta(db.appMeta, 'datasetId', s.datasetId);
  await setMeta(db.appMeta, 'deviceId', s.deviceId);
  await setMeta(db.appMeta, 'setupAt', Date.now());
  await setMeta(db.appMeta, 'offlineReady', s.offlineReady);
}
async function storeSession(db: GoldDb, s: SessionInput, offlineReady: boolean) {
  const prepared = await prepareSession(s, offlineReady);
  await db.transaction('rw', db.appMeta, db.keyMetadata, () => persistSession(db, prepared));
}

/** Creating a book: generate keys and wrap the key under the owner's passphrase, then upload ONLY the wrapped key. */
export async function createNewBook(db: GoldDb, transport: Transport, passphrase: string): Promise<void> {
  const strength = checkPassphrase(passphrase);
  if (!strength.ok) throw new Error(strength.hint);
  const datasetId = crypto.randomUUID();
  const dekRaw = newDatasetKeyBytes();
  const wrapped = await wrapDek(dekRaw, passphrase, datasetId);
  const r = await transport.createDataset({ datasetId, wrappedKey: wrapped, createdAt: Date.now() });
  if (r === 'exists') throw new Error('A book already exists in this account. Use "Connect this phone" instead.');
  await storeSession(db, { datasetId, dekRaw, wrapped }, true);
  await setMeta(db.appMeta, 'passphraseVerifiedAt', Date.now());
}

/** Connect a second phone by typing the passphrase. Not "offline ready" until the first full pull completes. */
export async function joinWithPassphrase(db: GoldDb, transport: Transport, passphrase: string): Promise<string> {
  const ds = await transport.getDataset();
  if (!ds) throw new Error('No book found in this account yet. Create one on the first phone.');
  const dekRaw = await unwrapDek(ds.wrappedKey, passphrase, ds.datasetId); // throws WrongPassphraseError
  await storeSession(db, { datasetId: ds.datasetId, dekRaw, wrapped: ds.wrappedKey }, false);
  await setMeta(db.appMeta, 'passphraseVerifiedAt', Date.now());
  return ds.datasetId;
}

export async function verifyPassphrase(db: GoldDb, session: Session, passphrase: string): Promise<boolean> {
  try {
    await unwrapDek(session.wrapped, passphrase, session.datasetId);
    await setMeta(db.appMeta, 'passphraseVerifiedAt', Date.now());
    return true;
  } catch {
    return false;
  }
}

export { storeSession as _storeSession, wipeLocal };

// A random recovery secret is independent of the login password, not stored in plaintext.
export function generateRecoveryCode(): string {
  return [...newDatasetKeyBytes()].map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase().match(/.{8}/g)!.join('-');
}
export function canonicalRecovery(code: string): string {
  const raw = code.replace(/[\s-]/g, '').toUpperCase();
  if (!/^[0-9A-F]{64}$/.test(raw)) throw new Error('Enter the full recovery key (64 hexadecimal characters).');
  return raw;
}
const fingerprint = (raw: Uint8Array) => sha256Hex(b64(raw));
async function checkedRaw(ds: DatasetRecord, secret: string, recovery = false) {
  const wrapper = recovery ? ds.recoveryKey : ds.wrappedKey;
  if (!wrapper) throw new Error('This book has no recovery key yet. Use its old passphrase.');
  const raw = await unwrapDek(wrapper, recovery ? canonicalRecovery(secret) : secret, ds.datasetId);
  if (raw.length !== 32 || ds.keyFingerprint && ds.keyFingerprint !== await fingerprint(raw)) throw new Error('Encryption key verification failed.');
  return raw;
}
function strongPassword(password: string) {
  const strength = checkPassphrase(password);
  if (!strength.ok) throw new Error(strength.hint);
}
export async function createPasswordBook(db: GoldDb, transport: Transport, password: string, recovery: string, ownerUid: string) {
  strongPassword(password);
  if (await transport.getDataset()) throw new Error('Books already exist. Sign in to connect.');
  // Deterministic first-book ID prevents two concurrent first-time setups creating two books.
  const datasetId = `book-${(await sha256Hex(ownerUid)).slice(0,32)}`;
  const raw = newDatasetKeyBytes();
  const [wrappedKey, recoveryKey, keyFingerprint] = await Promise.all([
    wrapDek(raw, password, datasetId), wrapDek(raw, canonicalRecovery(recovery), datasetId), fingerprint(raw),
  ]);
  if (await transport.createDataset({ datasetId, wrappedKey, recoveryKey, keyFingerprint, revision: 1, createdAt: Date.now() }) === 'exists') throw new Error('Books already exist. Sign in to connect.');
  await storeSession(db, { datasetId, dekRaw: raw, wrapped: wrappedKey, recoveryKey, ownerUid }, true);
}
export async function openPasswordBook(db: GoldDb, transport: Transport, password: string, ownerUid: string) {
  const ds = await transport.getDataset();
  if (!ds?.recoveryKey) throw new Error('This is an older book. Upgrade with the original passphrase first.');
  const raw = await checkedRaw(ds, password);
  await storeSession(db, { datasetId: ds.datasetId, dekRaw: raw, wrapped: ds.wrappedKey, recoveryKey: ds.recoveryKey, ownerUid }, false);
}
// A paired phone retains a sealed copy of the raw DEK and a non-extractable device wrapping key.
// This allows rewrapping after an email reset, without storing the password or making the event key extractable.
export async function localRaw(db: GoldDb, session: Session, legacySecret?: string): Promise<Uint8Array> {
  const key = await getMeta<CryptoKey>(db.keyMetadata, 'deviceKey');
  const sealed = await getMeta<{n:string;c:string}>(db.keyMetadata, 'sealedDek');
  if (key && sealed) return unb64(await openJson<string>(key, `device-key|${session.datasetId}`, sealed));
  if (!legacySecret) throw new Error('This older phone needs the original passphrase once to upgrade.');
  const raw = await unwrapDek(session.wrapped, legacySecret, session.datasetId);
  // Prove it is the same key as the currently open local book.
  const challenge = await sealJson(session.dek, 'local-key-check', 'ok');
  await openJson(await importDek(raw), 'local-key-check', challenge);
  return raw;
}
export async function updateBookPassword(db: GoldDb, transport: Transport, ds: DatasetRecord, raw: Uint8Array, password: string, ownerUid: string, newRecovery?: string, session?: Session) {
  strongPassword(password);
  if (ds.keyFingerprint && ds.keyFingerprint !== await fingerprint(raw)) throw new Error('The key does not match the cloud book.');
  if (session && (session.datasetId !== ds.datasetId || session.ownerUid && session.ownerUid !== ownerUid)) throw new Error('This phone belongs to a different book or account.');
  const wrappedKey = await wrapDek(raw, password, ds.datasetId, ds.wrappedKey.kv);
  const recoveryKey = newRecovery ? await wrapDek(raw, canonicalRecovery(newRecovery), ds.datasetId, ds.wrappedKey.kv) : ds.recoveryKey;
  if (!recoveryKey) throw new Error('Save a recovery key before upgrading.');
  await transport.replaceKeyMetadata(ds.datasetId, ds.revision ?? 0, { wrappedKey, recoveryKey, keyFingerprint: await fingerprint(raw) });
  const offlineReady = session ? !!await getMeta<boolean>(db.appMeta, 'offlineReady') : false;
  await storeSession(db, { datasetId: ds.datasetId, dekRaw: raw, wrapped: wrappedKey, recoveryKey, ownerUid, deviceId: session?.deviceId }, offlineReady);
}
export async function recoverPasswordBook(db: GoldDb, transport: Transport, password: string, recovery: string, ownerUid: string) {
  const ds = await transport.getDataset();
  if (!ds) throw new Error('No books found.');
  await updateBookPassword(db, transport, ds, await checkedRaw(ds, recovery, true), password, ownerUid);
}
export async function upgradeLegacyBook(db: GoldDb, transport: Transport, password: string, oldPassphrase: string, recovery: string, ownerUid: string, session?: Session) {
  const ds = await transport.getDataset();
  if (!ds || session && session.datasetId !== ds.datasetId) throw new Error('Cloud book does not match.');
  if (ds.recoveryKey) throw new Error('This book is already upgraded. Use your password or recovery key.');
  const raw = await checkedRaw(ds, oldPassphrase);
  if (session) await openJson(await importDek(raw), 'local-key-check', await sealJson(session.dek, 'local-key-check', 'ok'));
  await updateBookPassword(db, transport, ds, raw, password, ownerUid, recovery, session);
}
/** Re-link the current (verified by Auth) password on an already connected phone.
 * Does not touch ledger events, outbox, cursor, or DEK. Legacy devices need their old passphrase once.
 */
export async function relinkFromDevice(db: GoldDb, transport: Transport, session: Session, password: string, ownerUid: string, legacySecret?: string, newRecovery?: string) {
  const ds = await transport.getDataset();
  if (!ds || ds.datasetId !== session.datasetId || session.ownerUid && session.ownerUid !== ownerUid) throw new Error('Sign in to the account that owns these books.');
  const raw = await localRaw(db, session, legacySecret);
  if (!ds.keyFingerprint) {
    if (!legacySecret) throw new Error('Enter the original passphrase once to upgrade this book.');
    const original = await checkedRaw(ds, legacySecret);
    if (await fingerprint(original) !== await fingerprint(raw)) throw new Error('The local and cloud books do not match.');
  }
  await updateBookPassword(db, transport, ds, raw, password, ownerUid, newRecovery, session);
}
/** Refresh wrapper metadata for backups without changing the local event key. */
export async function refreshBookMetadata(db: GoldDb, transport: Transport, session: Session) {
  const ds = await transport.getDataset();
  if (!ds || ds.datasetId !== session.datasetId || !ds.recoveryKey || !ds.keyFingerprint) return;
  const raw = await localRaw(db, session);
  if (ds.keyFingerprint !== await fingerprint(raw)) throw new Error('Cloud book key does not match this device.');
  await db.transaction('rw', db.keyMetadata, async () => {
    await setMeta(db.keyMetadata, 'wrapped', ds.wrappedKey);
    await setMeta(db.keyMetadata, 'recoveryKey', ds.recoveryKey);
  });
}
