import Dexie, { type Table } from 'dexie';
import type { LedgerEvent } from '../../domain/types';
import type { Envelope } from '../crypto/crypto';

export interface StoredEvent {
  id: string;
  entityId: string;
  entityKind: string;
  event: LedgerEvent;
  envelope: Envelope; // kept byte-for-byte so retries and backups reuse the exact ciphertext
  source: 'local' | 'remote' | 'restore';
  ackedAt: number | null; // epoch ms when the server confirmed it (null = not yet)
}
export interface OutboxEntry {
  seq?: number;
  eventId: string;
  envelope: Envelope;
  attempts: number;
  nextAttemptAt: number;
  lastError?: string;
  blocked?: string; // integrity problem: needs a human, never retried blindly
}
export interface QuarantineEntry {
  id: string;
  reason: 'integrity' | 'unsupported' | 'invalid';
  detail: string;
  envelope: Envelope;
  at: number;
}
export interface KV {
  key: string;
  value: unknown;
}

export class GoldDb extends Dexie {
  appMeta!: Table<KV, string>;
  events!: Table<StoredEvent, string>;
  outbox!: Table<OutboxEntry, number>;
  syncState!: Table<KV, string>;
  quarantine!: Table<QuarantineEntry, string>;
  backupMeta!: Table<KV, string>;
  keyMetadata!: Table<KV, string>;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      appMeta: 'key',
      events: 'id, entityId, entityKind',
      outbox: '++seq, &eventId, nextAttemptAt',
      syncState: 'key',
      quarantine: 'id',
      backupMeta: 'key',
      keyMetadata: 'key',
    });
  }
}

export async function getMeta<T>(table: Table<KV, string>, key: string): Promise<T | undefined> {
  return (await table.get(key))?.value as T | undefined;
}
export const setMeta = (table: Table<KV, string>, key: string, value: unknown) => table.put({ key, value });

export async function wipeLocal(db: GoldDb): Promise<void> {
  await db.transaction('rw', db.tables, async () => {
    for (const t of db.tables) await t.clear();
  });
}
