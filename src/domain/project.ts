import { calcGoldPayment, calcOrder, type OrderCalc } from './calc';
import { FINANCIAL_ORDER_FIELDS } from './types';
import type { EntityKind, LedgerEvent, OrderFields, PartyFields, PaymentFields, Scalar } from './types';
import { isSafeInt } from './num';

/*
 * Deterministic projection. The same SET of events always yields the same books, regardless of the order
 * they arrived in or which phone created them. Nothing here reads a clock.
 *
 *  - Events of one entity form a DAG through `prev`.
 *  - A field's value is taken from the latest non-dominated writer(s). If two concurrent writers disagree,
 *    the field is a CONFLICT: a provisional value is shown (lowest event id, purely for determinism) and the
 *    owner must resolve it by creating a `resolve` event that merges both heads. Nothing is silently dropped.
 *  - An event whose prerequisites have not arrived yet is held back ("pending"), never discarded.
 */

export interface FieldConflict {
  field: string;
  candidates: { eventId: string; value: Scalar; deviceId: string; recordedAt: string }[];
}
export interface Review {
  kind: 'cancel-vs-edit';
  eventIds: [string, string];
  message: string;
}
export interface EntityState<F> {
  id: string;
  kind: EntityKind;
  fields: Partial<F>;
  conflicts: FieldConflict[];
  reviews: Review[];
  heads: string[];
  eventCount: number;
  pendingEventIds: string[];
  createdAt: string;
  updatedAt: string;
  voidNotes: string[];
}

const canon = (v: Scalar) => JSON.stringify(v);

export function projectEntity<F>(kind: EntityKind, id: string, all: LedgerEvent[]): EntityState<F> | null {
  const events = all.filter((e) => e.entityId === id && e.entityKind === kind);
  const createId = events.filter((e) => e.kind === 'create').map((e) => e.id).sort()[0];
  if (!createId) return null;

  // Apply in deterministic topological order (ties: smallest id first); hold back events with missing ancestors.
  const applied: LedgerEvent[] = [];
  const appliedIds = new Set<string>();
  const anc = new Map<string, Set<string>>();
  let remaining = events.filter((e) => e.kind !== 'create' || e.id === createId);
  for (;;) {
    const ready = remaining
      .filter((e) => (e.kind === 'create' ? e.prev.length === 0 : e.prev.length > 0 && e.prev.every((p) => appliedIds.has(p))))
      .sort((a, b) => (a.id < b.id ? -1 : 1));
    if (ready.length === 0) break;
    const next = ready[0];
    const a = new Set<string>();
    for (const p of next.prev) {
      a.add(p);
      for (const x of anc.get(p) ?? []) a.add(x);
    }
    anc.set(next.id, a);
    applied.push(next);
    appliedIds.add(next.id);
    remaining = remaining.filter((e) => e.id !== next.id);
  }
  if (!appliedIds.has(createId)) return null;
  const pendingEventIds = remaining.map((e) => e.id).sort();

  const referenced = new Set(applied.flatMap((e) => e.prev));
  const heads = applied.filter((e) => !referenced.has(e.id)).map((e) => e.id).sort();

  const fieldNames = new Set(applied.flatMap((e) => Object.keys(e.fields)));
  const fields: Record<string, Scalar> = {};
  const conflicts: FieldConflict[] = [];
  for (const f of [...fieldNames].sort()) {
    const writers = applied.filter((e) => f in e.fields);
    const live = writers.filter((w) => !writers.some((o) => o !== w && anc.get(o.id)!.has(w.id)));
    const distinct = new Set(live.map((w) => canon(w.fields[f])));
    const sorted = [...live].sort((a, b) => (a.id < b.id ? -1 : 1));
    fields[f] = sorted[0].fields[f];
    if (distinct.size > 1) {
      conflicts.push({
        field: f,
        candidates: sorted.map((w) => ({ eventId: w.id, value: w.fields[f], deviceId: w.deviceId, recordedAt: w.recordedAt })),
      });
    }
  }

  // Soft review: a cancellation made concurrently with a financial edit, not yet merged by a later event.
  const reviews: Review[] = [];
  if (kind === 'order') {
    const cancels = applied.filter((e) => e.fields.status === 'cancelled');
    const edits = applied.filter((e) => FINANCIAL_ORDER_FIELDS.some((k) => k in e.fields));
    const merges = applied.filter((e) => e.kind === 'resolve');
    for (const c of cancels)
      for (const ed of edits) {
        if (c.id === ed.id) continue;
        const concurrent = !anc.get(c.id)!.has(ed.id) && !anc.get(ed.id)!.has(c.id);
        if (!concurrent) continue;
        const merged = merges.some((r) => anc.get(r.id)!.has(c.id) && anc.get(r.id)!.has(ed.id));
        if (!merged) reviews.push({ kind: 'cancel-vs-edit', eventIds: [c.id, ed.id], message: 'This order was cancelled on one phone and edited on another.' });
      }
  }

  const voidNotes = applied.filter((e) => e.entityKind === 'payment' && e.fields.voided === true && e.note).map((e) => e.note!);

  return {
    id,
    kind,
    fields: fields as Partial<F>,
    conflicts,
    reviews,
    heads,
    eventCount: applied.length,
    pendingEventIds,
    createdAt: applied.find((e) => e.id === createId)!.recordedAt,
    updatedAt: applied[applied.length - 1].recordedAt,
    voidNotes,
  };
}

// ------------------------------------------------------------------------------------------------
// Whole-book projection
// ------------------------------------------------------------------------------------------------

export interface PaymentView {
  id: string;
  fields: PaymentFields;
  creditPaise: number; // INR value credited to the order
  fineMg: number | null; // fine gold received (gold payments)
  voided: boolean;
  voidNotes: string[];
  possibleDuplicate: boolean;
  state: EntityState<PaymentFields>;
}
export interface OrderView {
  id: string;
  fields: OrderFields;
  calc: OrderCalc | null;
  payments: PaymentView[];
  effectiveTotalPaise: number; // 0 for cancelled orders
  paidPaise: number;
  balancePaise: number; // >0 = party owes us, <0 = we owe party (overpaid / refund due)
  fineGoldReceivedMg: number;
  problems: string[];
  state: EntityState<OrderFields>;
}
export interface PartyView {
  id: string;
  fields: PartyFields;
  orders: OrderView[];
  balancePaise: number;
  state: EntityState<PartyFields>;
}
export interface Issue {
  severity: 'conflict' | 'review' | 'warning' | 'sync';
  entityKind: EntityKind;
  entityId: string;
  message: string;
}
export interface Book {
  parties: PartyView[];
  orders: OrderView[];
  payments: PaymentView[];
  issues: Issue[];
  totalOutstandingPaise: number;
  totalOwedByUsPaise: number;
  pendingEventCount: number;
}

function groupIds(events: LedgerEvent[], kind: EntityKind): string[] {
  return [...new Set(events.filter((e) => e.entityKind === kind).map((e) => e.entityId))].sort();
}

export function projectBook(events: LedgerEvent[]): Book {
  const issues: Issue[] = [];
  const byEntity = new Map<string, LedgerEvent[]>();
  for (const e of events) {
    const k = `${e.entityKind}:${e.entityId}`;
    (byEntity.get(k) ?? byEntity.set(k, []).get(k)!).push(e);
  }
  const proj = <F>(kind: EntityKind, id: string) => projectEntity<F>(kind, id, byEntity.get(`${kind}:${id}`) ?? []);
  let pendingEventCount = 0;

  const note = (s: EntityState<unknown>, label: string) => {
    pendingEventCount += s.pendingEventIds.length;
    if (s.pendingEventIds.length) issues.push({ severity: 'sync', entityKind: s.kind, entityId: s.id, message: `${label}: ${s.pendingEventIds.length} change(s) waiting for earlier data to arrive.` });
    for (const c of s.conflicts)
      issues.push({ severity: 'conflict', entityKind: s.kind, entityId: s.id, message: `${label}: "${c.field}" was changed to different values on two phones.` });
    for (const r of s.reviews) issues.push({ severity: 'review', entityKind: s.kind, entityId: s.id, message: `${label}: ${r.message}` });
  };

  // payments
  const paymentStates = groupIds(events, 'payment')
    .map((id) => proj<PaymentFields>('payment', id))
    .filter((x): x is EntityState<PaymentFields> => !!x);
  const payments: PaymentView[] = paymentStates.map((s) => {
    const f = s.fields as PaymentFields;
    let credit = 0;
    let fine: number | null = null;
    if (f.mode === 'cash' && isSafeInt(f.amountPaise)) credit = f.amountPaise;
    if (f.mode === 'gold' && isSafeInt(f.grossMg) && isSafeInt(f.purityPermille) && isSafeInt(f.ratePaisePerG)) {
      const g = calcGoldPayment({ grossMg: f.grossMg, purityPermille: f.purityPermille, ratePaisePerG: f.ratePaisePerG });
      credit = g.creditPaise;
      fine = g.fineMg;
    }
    return { id: s.id, fields: f, creditPaise: credit, fineMg: fine, voided: f.voided === true, voidNotes: s.voidNotes, possibleDuplicate: false, state: s };
  });
  // Possible duplicates (informational only; never auto-deleted)
  const seen = new Map<string, PaymentView>();
  for (const p of payments) {
    if (p.voided) continue;
    const key = `${p.fields.orderId}|${p.fields.payDate}|${p.fields.mode}|${p.creditPaise}`;
    const other = seen.get(key);
    if (other) {
      p.possibleDuplicate = other.possibleDuplicate = true;
    } else seen.set(key, p);
  }
  for (const p of payments) {
    note(p.state, 'Payment');
    if (p.possibleDuplicate) issues.push({ severity: 'warning', entityKind: 'payment', entityId: p.id, message: 'Possible duplicate payment (same order, date, mode and amount). Void one if it was entered twice.' });
  }

  // orders
  const orderStates = groupIds(events, 'order')
    .map((id) => proj<OrderFields>('order', id))
    .filter((x): x is EntityState<OrderFields> => !!x);
  const orders: OrderView[] = orderStates.map((s) => {
    const f = s.fields as OrderFields;
    const problems: string[] = [];
    let calc: OrderCalc | null = null;
    try {
      calc = calcOrder({ grossMg: f.grossMg, purityPermille: f.purityPermille, wastageBp: f.wastageBp, makingPaisePerG: f.makingPaisePerG, ratePaisePerG: f.ratePaisePerG });
    } catch {
      problems.push('Order values are incomplete or out of range.');
    }
    const mine = payments.filter((p) => p.fields.orderId === s.id).sort((a, b) => (a.fields.payDate + a.id < b.fields.payDate + b.id ? -1 : 1));
    const live = mine.filter((p) => !p.voided);
    const paid = live.reduce((a, p) => a + p.creditPaise, 0);
    const eff = f.status === 'cancelled' ? 0 : calc?.totalPaise ?? 0;
    if (f.status === 'cancelled' && live.length) problems.push('Cancelled order has payments: refund or void them.');
    if (eff > 0 && paid > eff) problems.push('Overpaid.');
    return {
      id: s.id,
      fields: f,
      calc,
      payments: mine,
      effectiveTotalPaise: eff,
      paidPaise: paid,
      balancePaise: eff - paid,
      fineGoldReceivedMg: live.reduce((a, p) => a + (p.fineMg ?? 0), 0),
      problems,
      state: s,
    };
  });
  for (const o of orders) {
    note(o.state, `Order "${o.fields.item ?? '?'}"`);
    for (const pr of o.problems) issues.push({ severity: 'warning', entityKind: 'order', entityId: o.id, message: `Order "${o.fields.item ?? '?'}": ${pr}` });
  }

  // parties
  const partyStates = groupIds(events, 'party')
    .map((id) => proj<PartyFields>('party', id))
    .filter((x): x is EntityState<PartyFields> => !!x);
  const parties: PartyView[] = partyStates.map((s) => {
    const mine = orders.filter((o) => o.fields.partyId === s.id).sort((a, b) => (a.fields.orderDate + a.id < b.fields.orderDate + b.id ? 1 : -1));
    return { id: s.id, fields: s.fields as PartyFields, orders: mine, balancePaise: mine.reduce((a, o) => a + o.balancePaise, 0), state: s };
  });
  for (const p of parties) note(p.state, `Party "${p.fields.name ?? '?'}"`);

  // orphans: records whose parent has not arrived (yet)
  const partyIds = new Set(parties.map((p) => p.id));
  const orderIds = new Set(orders.map((o) => o.id));
  for (const o of orders)
    if (!partyIds.has(o.fields.partyId)) issues.push({ severity: 'sync', entityKind: 'order', entityId: o.id, message: `Order "${o.fields.item}" belongs to a party that has not arrived yet.` });
  for (const p of payments)
    if (!orderIds.has(p.fields.orderId)) issues.push({ severity: 'sync', entityKind: 'payment', entityId: p.id, message: 'A payment belongs to an order that has not arrived yet.' });

  // Keep orphan-parent orders out of the totals until the parent arrives; payments with a missing order count nowhere.
  const visibleOrders = orders.filter((o) => partyIds.has(o.fields.partyId));
  const totalOutstandingPaise = parties.filter((p) => p.balancePaise > 0).reduce((a, p) => a + p.balancePaise, 0);
  const totalOwedByUsPaise = parties.filter((p) => p.balancePaise < 0).reduce((a, p) => a - p.balancePaise, 0);

  return { parties, orders: visibleOrders, payments, issues, totalOutstandingPaise, totalOwedByUsPaise, pendingEventCount };
}
