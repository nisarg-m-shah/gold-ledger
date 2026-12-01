import { prepareSession, persistSession, canonicalRecovery, type Session } from '../../application/book';
import { validateEventShape } from '../../domain/schema';
import { decryptEvent, importDek, openJson, sealJson, sha256Hex, unwrapDek, IntegrityError, type Envelope, type WrappedKey } from '../crypto/crypto';
import { getMeta, setMeta, type GoldDb } from '../local/db';

/*
 * Backup file = everything needed to rebuild the books, already encrypted:
 *   - every event envelope (including ones not yet uploaded)
 *   - the passphrase-wrapped dataset key
 *   - a sealed manifest (count + hash of event ids) so a truncated or tampered file is detected
 * The plaintext key and passphrase are never in the file.
 */
const FORMAT = 'gold-ledger-backup';
const VERSION = 1;

interface BackupFile {
  format: string;
  v: number;
  datasetId: string;
  createdAt: string;
  wrappedKey: WrappedKey;
  recoveryKey?: WrappedKey;
  manifest: { n: string; c: string };
  events: Envelope[];
}
interface Manifest {
  datasetId: string;
  count: number;
  idsHash: string;
  pendingCount: number;
}

const manifestAad = (datasetId: string) => `backup-manifest|v${VERSION}|${datasetId}`;
const idsHash = (ids: string[]) => sha256Hex([...ids].sort().join('\n'));

export class BackupError extends Error {}

export async function exportBackup(db: GoldDb, s: Session) {
  // One read transaction = a consistent snapshot even if a write lands mid-export.
  const { rows, pending } = await db.transaction('r', db.events, db.outbox, async () => ({
    rows: await db.events.toArray(),
    pending: await db.outbox.count(),
  }));
  rows.sort((a, b) => (a.id < b.id ? -1 : 1));
  const manifest: Manifest = { datasetId: s.datasetId, count: rows.length, idsHash: await idsHash(rows.map((r) => r.id)), pendingCount: pending };
  const file: BackupFile = {
    format: FORMAT,
    v: VERSION,
    datasetId: s.datasetId,
    createdAt: new Date().toISOString(),
    wrappedKey: await getMeta<WrappedKey>(db.keyMetadata, 'wrapped') ?? s.wrapped,
    recoveryKey: await getMeta<WrappedKey>(db.keyMetadata, 'recoveryKey') ?? s.recoveryKey,
    manifest: await sealJson(s.dek, manifestAad(s.datasetId), manifest),
    events: rows.map((r) => r.envelope),
  };
  const stamp = file.createdAt.slice(0, 16).replace(/[-:T]/g, '');
  return { json: JSON.stringify(file), filename: `gold-ledger-backup-${stamp}.json`, count: rows.length, pending };
}

// Record a handoff only after the download/share was initiated, not when a share is cancelled.
// A browser cannot verify that a file was saved to independent storage.
export async function recordBackupHandoff(db: GoldDb, backup: { count: number; pending: number }, method: 'shared' | 'downloaded') {
  await setMeta(db.backupMeta, 'lastExport', { at: Date.now(), count: backup.count, pending: backup.pending, confirmed: false, method });
}

export function parseBackup(text: string): BackupFile {
  let f: BackupFile;
  try {
    f = JSON.parse(text);
  } catch {
    throw new BackupError('This file is not a valid backup (could not read it).');
  }
  if (f?.format !== FORMAT || typeof f.datasetId !== 'string' || !Array.isArray(f.events) || !f.wrappedKey || !f.manifest)
    throw new BackupError('This file is not a Gold Ledger backup.');
  if (f.v !== VERSION) throw new BackupError(`Backup version ${f.v} is not supported by this app version. Update the app.`);
  return f;
}

export interface ImportResult {
  added: number;
  alreadyHad: number;
  datasetId: string;
  createdNewBook: boolean;
}

/**
 * Verify EVERYTHING first (key, manifest, every event), then merge in one transaction.
 * A wrong code or a damaged file changes nothing. Re-importing the same file adds nothing.
 */
export async function importBackup(db: GoldDb, text: string, session: Session | null, passphrase?: string): Promise<ImportResult> {
  const f = parseBackup(text);

  let dek: CryptoKey;
  let dekRaw: Uint8Array | null = null;
  if (session) {
    if (session.datasetId !== f.datasetId) throw new BackupError('This backup belongs to a DIFFERENT book than the one on this phone. Nothing was changed.');
    dek = session.dek;
  } else {
    if (!passphrase) throw new BackupError('The passphrase is needed to open this backup.');
    try { dekRaw = await unwrapDek(f.wrappedKey, passphrase, f.datasetId); }
    catch (e) { if (!f.recoveryKey) throw e; dekRaw = await unwrapDek(f.recoveryKey, canonicalRecovery(passphrase), f.datasetId); }
    dek = await importDek(dekRaw, false);
  }

  let manifest: Manifest;
  try {
    manifest = await openJson<Manifest>(dek, manifestAad(f.datasetId), f.manifest);
  } catch (e) {
    throw e instanceof IntegrityError ? new BackupError('The backup is damaged or was altered (manifest check failed). Nothing was changed.') : e;
  }
  if (manifest.datasetId !== f.datasetId || manifest.count !== f.events.length || manifest.idsHash !== (await idsHash(f.events.map((e) => e.id))))
    throw new BackupError('The backup is incomplete or was altered (event list does not match). Nothing was changed.');

  const decoded = [];
  for (const env of f.events) {
    let obj: unknown;
    try {
      obj = await decryptEvent(dek, f.datasetId, env);
    } catch {
      throw new BackupError('The backup contains an event that failed verification. Nothing was changed.');
    }
    if (!validateEventShape(obj)) throw new BackupError('The backup contains an event this app version does not understand. Update the app. Nothing was changed.');
    decoded.push({ env, event: obj });
  }

  const existing = new Set((await db.events.bulkGet(decoded.map((d) => d.event.id))).filter(Boolean).map((r) => r!.id));
  const fresh = decoded.filter((d) => !existing.has(d.event.id));

  const prepared = !session ? await prepareSession({ datasetId: f.datasetId, dekRaw: dekRaw!, wrapped: f.wrappedKey, recoveryKey: f.recoveryKey }, true) : null;
  await db.transaction('rw', db.events, db.outbox, db.appMeta, db.keyMetadata, async () => {
    if (prepared) await persistSession(db, prepared);
    await db.events.bulkAdd(fresh.map((d) => ({ id: d.event.id, entityId: d.event.entityId, entityKind: d.event.entityKind, event: d.event, envelope: d.env, source: 'restore' as const, ackedAt: null })));
    // Whether the cloud has them is unknown: queue them; the server answers "exists-same" for ones it already has.
    await db.outbox.bulkAdd(fresh.map((d) => ({ eventId: d.event.id, envelope: d.env, attempts: 0, nextAttemptAt: 0 })));
  });
  return { added: fresh.length, alreadyHad: decoded.length - fresh.length, datasetId: f.datasetId, createdNewBook: !session };
}
