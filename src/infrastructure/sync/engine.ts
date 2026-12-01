import { validateEventShape } from '../../domain/schema';
import { decryptEvent, IntegrityError } from '../crypto/crypto';
import { getMeta, setMeta, type GoldDb, type StoredEvent } from '../local/db';
import { TransportError, type Transport } from './transport';

export type SyncPhase = 'idle' | 'syncing';
export interface SyncStatus {
  phase: SyncPhase;
  online: boolean | null; // last known transport reachability (null = never tried)
  authProblem: boolean;
  pending: number; // events committed locally but not yet confirmed by the server
  quarantined: number; // events that could not be trusted/applied (integrity / unsupported)
  blocked: number;
  lastSyncAt: number | null;
  lastError: string | null;
  offlineReady: boolean;
}

const PAGE = 200;
const BASE_DELAY = 2_000;
const MAX_DELAY = 5 * 60_000;
export const backoff = (attempts: number, rnd = Math.random) =>
  Math.min(MAX_DELAY, BASE_DELAY * 2 ** Math.min(attempts, 10)) * (0.5 + rnd() / 2);

export class SyncEngine {
  private running: Promise<void> | null = null;
  private listeners = new Set<(s: SyncStatus) => void>();
  status: SyncStatus = { phase: 'idle', online: null, authProblem: false, pending: 0, quarantined: 0, blocked: 0, lastSyncAt: null, lastError: null, offlineReady: false };

  constructor(
    private db: GoldDb,
    private transport: Transport,
    private dek: CryptoKey,
    private datasetId: string,
    private now: () => number = Date.now,
  ) {}

  subscribe(cb: (s: SyncStatus) => void) {
    this.listeners.add(cb);
    cb(this.status);
    return () => this.listeners.delete(cb);
  }
  private emit(patch: Partial<SyncStatus>) {
    this.status = { ...this.status, ...patch };
    for (const l of this.listeners) l(this.status);
  }

  async refreshCounts() {
    const [pending, quarantined, blocked, ready, last] = await Promise.all([
      this.db.outbox.count(),
      this.db.quarantine.count(),
      this.db.outbox.filter((o) => !!o.blocked).count(),
      getMeta<boolean>(this.db.appMeta, 'offlineReady'),
      getMeta<number>(this.db.syncState, 'lastSyncAt'),
    ]);
    this.emit({ pending, quarantined, blocked, offlineReady: !!ready, lastSyncAt: last ?? null });
  }

  /** Run one full push+pull cycle. Concurrent callers share the same run. Never throws. */
  syncOnce(opts: { full?: boolean } = {}): Promise<void> {
    if (this.running) return this.running;
    this.running = (async () => {
      this.emit({ phase: 'syncing' });
      try {
        await this.push();
        await this.pull(!!opts.full);
        await setMeta(this.db.syncState, 'lastSyncAt', this.now());
        this.emit({ online: true, authProblem: false, lastError: null });
      } catch (e) {
        this.handleError(e);
      } finally {
        this.emit({ phase: 'idle' });
        await this.refreshCounts();
        this.running = null;
      }
    })();
    return this.running;
  }

  private handleError(e: unknown) {
    if (e instanceof TransportError) {
      this.emit({
        online: e.code === 'offline' ? false : this.status.online,
        authProblem: e.code === 'auth' || e.code === 'permission',
        lastError: e.code === 'offline' ? null : e.message,
      });
    } else this.emit({ lastError: e instanceof Error ? e.message : String(e) });
  }

  // ---- Push: stable ids + stored ciphertext make retries idempotent ----
  private async push() {
    const due = await this.db.outbox.where('nextAttemptAt').belowOrEqual(this.now()).sortBy('seq');
    for (const entry of due) {
      if (entry.blocked) continue;
      try {
        const res = await this.transport.put(this.datasetId, entry.envelope);
        if (res === 'exists-different') {
          // Same id, different ciphertext: an integrity failure, never an overwrite opportunity.
          await this.db.outbox.update(entry.seq!, { blocked: 'Cloud already has a DIFFERENT event with this id.' });
          continue;
        }
        await this.db.transaction('rw', this.db.outbox, this.db.events, async () => {
          await this.db.outbox.delete(entry.seq!);
          await this.db.events.update(entry.eventId, { ackedAt: this.now() });
        });
      } catch (e) {
        if (e instanceof TransportError && (e.code === 'offline' || e.code === 'auth' || e.code === 'permission')) throw e;
        const attempts = entry.attempts + 1;
        await this.db.outbox.update(entry.seq!, { attempts, nextAttemptAt: this.now() + backoff(attempts), lastError: e instanceof Error ? e.message : String(e) });
        if (e instanceof TransportError && e.code === 'quota') throw e;
      }
    }
  }

  // ---- Pull: decrypt+validate OUTSIDE the transaction, then commit events and cursor together ----
  private async pull(full: boolean) {
    const saved = full ? null : (await getMeta<string | null>(this.db.syncState, 'cursor')) ?? null;
    let cursor = this.transport.rewind(saved);
    for (;;) {
      const page = await this.transport.pull(this.datasetId, cursor, PAGE);
      const fresh = new Map<string, (typeof page.envelopes)[number]>();
      for (const env of page.envelopes) fresh.set(env.id, env);

      const toStore: StoredEvent[] = [];
      const toQuarantine: Parameters<GoldDb['quarantine']['put']>[0][] = [];
      const known = new Map((await this.db.events.bulkGet([...fresh.keys()])).filter(Boolean).map((r) => [r!.id, r!]));
      const ackIds: string[] = [];
      const mismatched: string[] = [];

      for (const env of fresh.values()) {
        const have = known.get(env.id);
        if (have) {
          if (have.envelope.c === env.c && have.envelope.n === env.n) ackIds.push(env.id); // cloud has exactly what we have
          else {
            mismatched.push(env.id); // same id, different ciphertext: never trust, never overwrite
            toQuarantine.push({ id: `${env.id}#cloud`, reason: 'integrity', detail: 'Cloud holds a different version of an event this phone already has.', envelope: env, at: this.now() });
          }
          continue;
        }
        try {
          const obj = await decryptEvent(this.dek, this.datasetId, env);
          if (!validateEventShape(obj)) {
            toQuarantine.push({ id: env.id, reason: 'unsupported', detail: 'Event format is newer than this app understands. Update the app.', envelope: env, at: this.now() });
            continue;
          }
          toStore.push({ id: obj.id, entityId: obj.entityId, entityKind: obj.entityKind, event: obj, envelope: env, source: 'remote', ackedAt: this.now() });
        } catch (e) {
          toQuarantine.push({ id: env.id, reason: e instanceof IntegrityError ? 'integrity' : 'invalid', detail: e instanceof Error ? e.message : String(e), envelope: env, at: this.now() });
        }
      }

      await this.db.transaction('rw', this.db.events, this.db.outbox, this.db.quarantine, this.db.syncState, async () => {
        if (toStore.length) await this.db.events.bulkAdd(toStore);
        for (const q of toQuarantine) await this.db.quarantine.put(q);
        for (const id of ackIds) {
          const o = await this.db.outbox.where('eventId').equals(id).first();
          if (o) {
            await this.db.outbox.delete(o.seq!);
            await this.db.events.update(id, { ackedAt: this.now() });
          }
        }
        for (const id of mismatched) {
          const o = await this.db.outbox.where('eventId').equals(id).first();
          if (o) await this.db.outbox.update(o.seq!, { blocked: 'Cloud already has a DIFFERENT event with this id.' });
        }
        for (const e of toStore) {
          const o = await this.db.outbox.where('eventId').equals(e.id).first();
          if (o) await this.db.outbox.delete(o.seq!);
        }
        if (page.nextCursor) await setMeta(this.db.syncState, 'cursor', page.nextCursor); // only after events are committed
      });
      if (page.nextCursor) {
        cursor = page.nextCursor;
      }
      if (!page.hasMore) break;
    }
    if (!(await getMeta<boolean>(this.db.appMeta, 'offlineReady'))) {
      // Marked ready only after a complete pull finished without interruption (S12).
      await setMeta(this.db.appMeta, 'offlineReady', true);
    }
  }
}
