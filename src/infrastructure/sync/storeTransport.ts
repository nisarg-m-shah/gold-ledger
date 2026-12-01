import Dexie, { type Table } from 'dexie';
import type { Envelope } from '../crypto/crypto';
import { TransportError, type DatasetRecord, type PullPage, type PutResult, type Transport } from './transport';

/** A trivially simple "cloud": a dataset record plus an append-only, sequence-numbered event list. */
export interface CloudStore {
  getDataset(): Promise<DatasetRecord | null>;
  setDataset(rec: DatasetRecord): Promise<boolean>; // false if one already exists
  replaceDataset(rec: DatasetRecord, expectedRevision: number): Promise<boolean>;
  getEvent(id: string): Promise<Envelope | null>;
  addEvent(env: Envelope): Promise<void>;
  listAfter(seq: number, limit: number): Promise<{ seq: number; env: Envelope }[]>;
  count(): Promise<number>;
}

export class MemoryStore implements CloudStore {
  dataset: DatasetRecord | null = null;
  events: { seq: number; env: Envelope }[] = [];
  private next = 1;
  async getDataset() { return this.dataset; }
  async setDataset(rec: DatasetRecord) {
    if (this.dataset) return false;
    this.dataset = rec;
    return true;
  }
  async replaceDataset(rec: DatasetRecord, expectedRevision: number) {
    if (!this.dataset || this.dataset.datasetId !== rec.datasetId || (this.dataset.revision ?? 0) !== expectedRevision) return false;
    this.dataset = rec; return true;
  }
  async getEvent(id: string) { return this.events.find((e) => e.env.id === id)?.env ?? null; }
  async addEvent(env: Envelope) { this.events.push({ seq: this.next++, env }); }
  async listAfter(seq: number, limit: number) { return this.events.filter((e) => e.seq > seq).slice(0, limit); }
  async count() { return this.events.length; }
}

/** Persists in the browser's IndexedDB so two tabs ("phones") on the same origin can share it in demo mode. */
export class DexieStore implements CloudStore {
  private db: Dexie;
  private ds: Table<DatasetRecord & { key: string }, string>;
  private ev: Table<{ seq?: number; id: string; env: Envelope }, number>;
  constructor(name = 'gold-demo-cloud') {
    this.db = new Dexie(name);
    this.db.version(1).stores({ ds: 'key', ev: '++seq, &id' });
    this.ds = this.db.table('ds');
    this.ev = this.db.table('ev');
  }
  async getDataset() {
    const r = await this.ds.get('dataset');
    if (!r) return null;
    const { key: _k, ...rest } = r;
    return rest;
  }
  async setDataset(rec: DatasetRecord) {
    return this.db.transaction('rw', this.ds, async () => {
      if (await this.ds.get('dataset')) return false;
      await this.ds.put({ key: 'dataset', ...rec });
      return true;
    });
  }
  async replaceDataset(rec: DatasetRecord, expectedRevision: number) {
    return this.db.transaction('rw', this.ds, async () => {
      const current = await this.ds.get('dataset');
      if (!current || current.datasetId !== rec.datasetId || (current.revision ?? 0) !== expectedRevision) return false;
      await this.ds.put({ key: 'dataset', ...rec }); return true;
    });
  }
  async getEvent(id: string) { return (await this.ev.where('id').equals(id).first())?.env ?? null; }
  async addEvent(env: Envelope) { await this.ev.add({ id: env.id, env }); }
  async listAfter(seq: number, limit: number) {
    const rows = await this.ev.where('seq').above(seq).limit(limit).toArray();
    return rows.map((r) => ({ seq: r.seq!, env: r.env }));
  }
  async count() { return this.ev.count(); }
}

export interface FaultFlags {
  /** Simulates "no internet": every call throws TransportError('offline'). */
  offline: boolean;
  /** Next N put() calls fail with a transient error before reaching the server. */
  failNextPuts: number;
  /** Next N put() calls are accepted by the server but the response is "lost" (client sees an error). */
  dropResponseNextPuts: number;
  /** pull() returns each envelope twice (duplicate delivery). */
  duplicatePull: boolean;
  /** Make the next pull() fail after returning its first page (mid-sync interruption). */
  failNextPulls: number;
}

export class StoreTransport implements Transport {
  readonly faults: FaultFlags = { offline: false, failNextPuts: 0, dropResponseNextPuts: 0, duplicatePull: false, failNextPulls: 0 };
  constructor(private store: CloudStore, private isSignedIn: () => boolean = () => true) {}

  private guard() {
    if (this.faults.offline) throw new TransportError('offline', 'No connection');
    if (!this.isSignedIn()) throw new TransportError('auth', 'Not signed in');
  }
  async getDataset() { this.guard(); return this.store.getDataset(); }
  async createDataset(rec: DatasetRecord) { this.guard(); return (await this.store.setDataset(rec)) ? 'created' as const : 'exists' as const; }
  async replaceKeyMetadata(datasetId: string, expectedRevision: number, next: Pick<DatasetRecord, 'wrappedKey' | 'recoveryKey' | 'keyFingerprint'>) {
    this.guard();
    const ds = await this.store.getDataset();
    if (!ds || ds.datasetId !== datasetId || !await this.store.replaceDataset({ ...ds, ...next, revision: expectedRevision + 1 }, expectedRevision)) throw new Error('Security settings changed on another device. Please retry.');
  }
  async put(_datasetId: string, env: Envelope): Promise<PutResult> {
    this.guard();
    if (this.faults.failNextPuts > 0) {
      this.faults.failNextPuts--;
      throw new TransportError('transient', 'Injected failure');
    }
    const existing = await this.store.getEvent(env.id);
    if (existing) return existing.c === env.c && existing.n === env.n ? 'exists-same' : 'exists-different';
    await this.store.addEvent(env);
    if (this.faults.dropResponseNextPuts > 0) {
      this.faults.dropResponseNextPuts--;
      throw new TransportError('transient', 'Response lost');
    }
    return 'created';
  }
  async pull(_datasetId: string, cursor: string | null, limit: number): Promise<PullPage> {
    this.guard();
    if (this.faults.failNextPulls > 0) {
      this.faults.failNextPulls--;
      throw new TransportError('transient', 'Injected pull failure');
    }
    const after = cursor ? Number(cursor) : 0;
    const rows = await this.store.listAfter(after, limit + 1);
    const page = rows.slice(0, limit);
    const envelopes = page.flatMap((r) => (this.faults.duplicatePull ? [r.env, r.env] : [r.env]));
    return { envelopes, nextCursor: page.length ? String(page[page.length - 1].seq) : null, hasMore: rows.length > limit };
  }
  rewind(cursor: string | null) { return cursor; }
}
