import { projectEntity, type EntityState } from '../domain/project';
import { validateFields } from '../domain/schema';
import type { EntityKind, LedgerEvent, OrderFields, PartyFields, PaymentFields, Scalar } from '../domain/types';
import { encryptEvent } from '../infrastructure/crypto/crypto';
import type { GoldDb } from '../infrastructure/local/db';

export class ValidationError extends Error {
  constructor(readonly problems: string[]) {
    super(problems.join('; '));
  }
}

export const todayIST = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

interface Draft {
  kind: LedgerEvent['kind'];
  entityKind: EntityKind;
  entityId: string;
  fields: Record<string, Scalar>;
  action: string;
  note?: string;
}

/**
 * Write side of the app. Every command: validate -> build immutable event -> encrypt (async, BEFORE the DB
 * transaction so IndexedDB doesn't auto-commit) -> ONE transaction that stores the event and queues it for upload.
 * No network is touched. Success is reported only after the local commit.
 */
export class Ledger {
  /** Test hook: runs inside the write transaction, after the event is stored, to simulate a failure (D01). */
  onBeforeCommit?: () => void | Promise<void>;

  constructor(
    private db: GoldDb,
    private dek: CryptoKey,
    readonly datasetId: string,
    readonly deviceId: string,
    private kv = 1,
  ) {}

  async entityState<F>(kind: EntityKind, id: string): Promise<EntityState<F> | null> {
    const rows = await this.db.events.where('entityId').equals(id).toArray();
    return projectEntity<F>(kind, id, rows.map((r) => r.event));
  }

  private async append(d: Draft): Promise<LedgerEvent> {
    const problems = validateFields(d.entityKind, d.fields, d.kind === 'create');
    if (problems.length) throw new ValidationError(problems);

    let prev: string[] = [];
    if (d.kind !== 'create') {
      const st = await this.entityState(d.entityKind, d.entityId);
      if (!st) throw new ValidationError([`${d.entityKind} not found`]);
      prev = st.heads;
    }
    const event: LedgerEvent = {
      v: 1,
      id: crypto.randomUUID(),
      kind: d.kind,
      entityKind: d.entityKind,
      entityId: d.entityId,
      deviceId: this.deviceId,
      recordedAt: new Date().toISOString(),
      prev,
      fields: d.fields,
      action: d.action,
      ...(d.note ? { note: d.note } : {}),
    };
    const envelope = await encryptEvent(this.dek, this.datasetId, event, this.kv);

    await this.db.transaction('rw', this.db.events, this.db.outbox, async () => {
      await this.db.events.add({ id: event.id, entityId: event.entityId, entityKind: event.entityKind, event, envelope, source: 'local', ackedAt: null });
      await this.db.outbox.add({ eventId: event.id, envelope, attempts: 0, nextAttemptAt: 0 });
      await this.onBeforeCommit?.();
    });
    return event;
  }

  // ---- Parties ----
  async createParty(f: Pick<PartyFields, 'name'> & Partial<PartyFields>) {
    const id = crypto.randomUUID();
    await this.append({ kind: 'create', entityKind: 'party', entityId: id, action: 'party.create', fields: { name: f.name.trim(), phone: f.phone ?? null, role: f.role ?? 'customer', note: f.note ?? null } });
    return id;
  }
  editParty(id: string, set: Partial<PartyFields>) {
    return this.append({ kind: 'set', entityKind: 'party', entityId: id, action: 'party.edit', fields: set as Record<string, Scalar> });
  }

  // ---- Orders ----
  async createOrder(f: Omit<OrderFields, 'status' | 'cancelReason' | 'note'> & Partial<Pick<OrderFields, 'status' | 'note'>>) {
    if (!(await this.entityState('party', f.partyId))) throw new ValidationError(['party not found on this phone']);
    const id = crypto.randomUUID();
    await this.append({ kind: 'create', entityKind: 'order', entityId: id, action: 'order.create', fields: { ...f, status: f.status ?? 'open', cancelReason: null, note: f.note ?? null } as Record<string, Scalar> });
    return id;
  }
  editOrder(id: string, set: Partial<OrderFields>) {
    return this.append({ kind: 'set', entityKind: 'order', entityId: id, action: 'order.edit', fields: set as Record<string, Scalar> });
  }
  async cancelOrder(id: string, reason: string) {
    if (!reason.trim()) throw new ValidationError(['A reason is required to cancel an order']);
    return this.append({ kind: 'set', entityKind: 'order', entityId: id, action: 'order.cancel', fields: { status: 'cancelled', cancelReason: reason.trim() } });
  }
  setOrderStatus(id: string, status: 'open' | 'delivered') {
    return this.append({ kind: 'set', entityKind: 'order', entityId: id, action: `order.${status}`, fields: { status, cancelReason: null } });
  }

  // ---- Payments ----
  async recordPayment(f: Omit<PaymentFields, 'voided' | 'note'> & { note?: string | null }) {
    if (!(await this.entityState('order', f.orderId))) throw new ValidationError(['order not found on this phone']);
    const id = crypto.randomUUID();
    await this.append({ kind: 'create', entityKind: 'payment', entityId: id, action: 'payment.record', fields: { ...f, note: f.note ?? null, voided: false } as Record<string, Scalar> });
    return id;
  }
  async voidPayment(id: string, reason: string) {
    if (!reason.trim()) throw new ValidationError(['A reason is required to void a payment']);
    return this.append({ kind: 'set', entityKind: 'payment', entityId: id, action: 'payment.void', fields: { voided: true }, note: reason.trim() });
  }

  // ---- Conflict resolution: a `resolve` event whose prev merges every current head ----
  resolve(entityKind: EntityKind, entityId: string, fields: Record<string, Scalar>, note: string) {
    return this.append({ kind: 'resolve', entityKind, entityId, action: 'conflict.resolve', fields, note });
  }
}
