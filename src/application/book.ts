import { getMeta, setMeta, wipeLocal, type GoldDb } from '../infrastructure/local/db';
import {
  checkPassphrase, decodePairing, decryptEvent, encodePairing, importDek, newDatasetKeyBytes, unwrapDek, wrapDek, type WrappedKey,
} from '../infrastructure/crypto/crypto';
import type { Transport } from '../infrastructure/sync/transport';

export interface Session {
  dek: CryptoKey;
  datasetId: string;
  deviceId: string;
  wrapped: WrappedKey;
}

export async function loadSession(db: GoldDb): Promise<Session | null> {
  const [datasetId, deviceId, dek, wrapped] = await Promise.all([
    getMeta<string>(db.appMeta, 'datasetId'),
    getMeta<string>(db.appMeta, 'deviceId'),
    getMeta<CryptoKey>(db.keyMetadata, 'dek'),
    getMeta<WrappedKey>(db.keyMetadata, 'wrapped'),
  ]);
  if (!datasetId || !deviceId || !dek || !wrapped) return null;
  return { dek, datasetId, deviceId, wrapped };
}

async function storeSession(db: GoldDb, s: { datasetId: string; dekRaw: Uint8Array; wrapped: WrappedKey; deviceId?: string }, offlineReady: boolean) {
  const dek = await importDek(s.dekRaw, false); // non-extractable from here on
  await db.transaction('rw', db.appMeta, db.keyMetadata, async () => {
    await setMeta(db.keyMetadata, 'dek', dek);
    await setMeta(db.keyMetadata, 'wrapped', s.wrapped);
    await setMeta(db.appMeta, 'datasetId', s.datasetId);
    await setMeta(db.appMeta, 'deviceId', s.deviceId ?? crypto.randomUUID());
    await setMeta(db.appMeta, 'setupAt', Date.now());
    await setMeta(db.appMeta, 'offlineReady', offlineReady);
  });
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

/** Connect a second phone with the key scanned from the first phone's QR. The key is proven correct by opening the wrapped copy's dataset id and, later, by decrypting events. */
export async function joinWithPairing(db: GoldDb, transport: Transport, pairingText: string): Promise<string> {
  const { datasetId, dekRaw } = decodePairing(pairingText);
  const ds = await transport.getDataset();
  if (!ds) throw new Error('No book found in this account yet.');
  if (ds.datasetId !== datasetId) throw new Error('This pairing code is for a different book than the one in this account.');
  // Prove the scanned key is right before saving anything: it must open a real event from the cloud (if any exist yet).
  const first = (await transport.pull(datasetId, null, 1)).envelopes[0];
  if (first) {
    try { await decryptEvent(await importDek(dekRaw, false), datasetId, first); }
    catch { throw new Error('The scanned key does not open this book. Scan again, or use the passphrase.'); }
  }
  await storeSession(db, { datasetId, dekRaw, wrapped: ds.wrappedKey }, false);
  return datasetId;
}

/** Phone 1: re-enter the passphrase to display a pairing payload for another phone. */
export async function makePairingPayload(session: Session, passphrase: string): Promise<string> {
  const dekRaw = await unwrapDek(session.wrapped, passphrase, session.datasetId);
  return encodePairing(session.datasetId, dekRaw);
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
