import 'fake-indexeddb/auto';
import { GoldDb } from '../src/infrastructure/local/db';
import { Ledger } from '../src/application/ledger';
import { createNewBook, joinWithPassphrase, loadSession } from '../src/application/book';
import { MemoryStore, StoreTransport } from '../src/infrastructure/sync/storeTransport';
import { SyncEngine } from '../src/infrastructure/sync/engine';
import { projectBook } from '../src/domain/project';

let n = 0;
export const PASS = 'correct horse battery staple';
export interface Device {
  db: GoldDb;
  transport: StoreTransport;
  ledger: Ledger;
  engine: SyncEngine;
  book: () => Promise<ReturnType<typeof projectBook>>;
}

async function mount(db: GoldDb, store: MemoryStore): Promise<Device> {
  const s = (await loadSession(db))!;
  const transport = new StoreTransport(store);
  return {
    db,
    transport,
    ledger: new Ledger(db, s.dek, s.datasetId, s.deviceId),
    engine: new SyncEngine(db, transport, s.dek, s.datasetId),
    book: async () => projectBook((await db.events.toArray()).map((r) => r.event)),
  };
}

/** Device A creates a book. Returns the device, the shared store and the recovery code. */
export async function firstDevice() {
  const store = new MemoryStore();
  const db = new GoldDb(`test-a-${++n}-${Math.random()}`);
  await createNewBook(db, new StoreTransport(store), PASS);
  return { store, recoveryCode: PASS, device: await mount(db, store) };
}

export async function secondDevice(store: MemoryStore, passphrase: string) {
  const db = new GoldDb(`test-b-${++n}-${Math.random()}`);
  await joinWithPassphrase(db, new StoreTransport(store), passphrase);
  const d = await mount(db, store);
  await d.engine.syncOnce({ full: true });
  return d;
}

export const baseOrder = (partyId: string) => ({
  partyId, orderDate: '2026-11-01', item: 'Gold chain', grossMg: 10_000, purityPermille: 916,
  wastageBp: 800, makingPaisePerG: 50_000, ratePaisePerG: 1_200_000,
});
