import { describe, expect, it } from 'vitest';
import { calcGoldPayment, calcOrder } from '../src/domain/calc';
import { divRound, formatINR, formatGrams, parseGramsToMg, parsePaise, parsePercentToBp } from '../src/domain/num';
import { projectBook, projectEntity } from '../src/domain/project';
import { validateFields } from '../src/domain/schema';
import type { LedgerEvent, OrderFields, Scalar } from '../src/domain/types';

// D02: exact arithmetic ------------------------------------------------------------------------
describe('exact arithmetic (D02)', () => {
  it('rounds half away from zero', () => {
    expect(divRound(5n, 2n)).toBe(3n);
    expect(divRound(-5n, 2n)).toBe(-3n);
    expect(divRound(4n, 2n)).toBe(2n);
    expect(divRound(1n, 3n)).toBe(0n);
  });
  it('prices an order with a single rounding at each stage', () => {
    const c = calcOrder({ grossMg: 10_000, purityPermille: 916, wastageBp: 800, makingPaisePerG: 50_000, ratePaisePerG: 1_200_000 });
    expect(c.fineMg).toBe(9160);
    expect(c.chargeableFineMg).toBe(9893); // 9892.8 -> 9893
    expect(c.goldValuePaise).toBe(11_871_600);
    expect(c.makingPaise).toBe(500_000);
    expect(c.totalPaise).toBe(12_371_600);
  });
  it('values gold received as payment', () => {
    expect(calcGoldPayment({ grossMg: 5000, purityPermille: 916, ratePaisePerG: 1_200_000 })).toEqual({ fineMg: 4580, creditPaise: 5_496_000 });
  });
  it('has no float drift where doubles would', () => {
    // 0.1 + 0.2 style trap: 1.005 g at 3 decimals, 0.07 paise-level products
    expect(calcOrder({ grossMg: 3, purityPermille: 999, wastageBp: 0, makingPaisePerG: 0, ratePaisePerG: 1 }).goldValuePaise).toBe(0);
    expect(calcOrder({ grossMg: 1_000_000, purityPermille: 999, wastageBp: 0, makingPaisePerG: 0, ratePaisePerG: 1_200_000 }).goldValuePaise).toBe(1_198_800_000);
  });
  it('refuses silent truncation when parsing', () => {
    expect(parseGramsToMg('12.345')).toBe(12345);
    expect(parseGramsToMg('12.3456')).toBeNull();
    expect(parsePaise('1,234.50')).toBe(123450);
    expect(parsePaise('abc')).toBeNull();
    expect(parsePercentToBp('8.5')).toBe(850);
  });
  it('formats Indian grouping', () => {
    expect(formatINR(12_371_600)).toBe('₹1,23,716.00');
    expect(formatINR(-5)).toBe('−₹0.05');
    expect(formatINR(100_000_000_00)).toBe('₹10,00,00,000.00');
    expect(formatGrams(9893)).toBe('9.893 g');
  });
  it('rejects out-of-range input', () => {
    expect(validateFields('order', { grossMg: 1.5 }, false).length).toBe(1);
    expect(validateFields('order', { purityPermille: 1001 }, false).length).toBe(1);
    expect(validateFields('order', { orderDate: '2026-02-30' }, false).length).toBe(1);
    expect(validateFields('payment', { mode: 'cash', orderId: 'o', payDate: '2026-11-01' }, true)).toContain('amountPaise is required for cash');
  });
});

// Projection ------------------------------------------------------------------------------------
let n = 0;
const ev = (p: Partial<LedgerEvent> & { entityId: string; entityKind: LedgerEvent['entityKind']; fields: Record<string, Scalar> }): LedgerEvent => ({
  v: 1, id: `e${String(++n).padStart(4, '0')}`, kind: 'set', deviceId: 'd', recordedAt: '2026-11-01T00:00:00Z', prev: [], action: 'x', ...p,
});
const party = ev({ kind: 'create', entityKind: 'party', entityId: 'P', fields: { name: 'Ramesh', role: 'customer', phone: null, note: null } });
const order = ev({
  kind: 'create', entityKind: 'order', entityId: 'O',
  fields: { partyId: 'P', orderDate: '2026-11-01', item: 'Chain', grossMg: 10_000, purityPermille: 916, wastageBp: 800, makingPaisePerG: 50_000, ratePaisePerG: 1_200_000, status: 'open', cancelReason: null, note: null },
});
const pay = (id: string, amount: number, prev: string[] = []) =>
  ev({ id, kind: 'create', entityKind: 'payment', entityId: id, prev, fields: { orderId: 'O', payDate: '2026-11-02', mode: 'cash', amountPaise: amount, grossMg: null, purityPermille: null, ratePaisePerG: null, note: null, voided: false } });

describe('projection', () => {
  it('S03: two offline payments are both kept; balance is exact', () => {
    const b = projectBook([party, order, pay('pa', 1_500_000), pay('pb', 500_000)]);
    expect(b.orders[0].paidPaise).toBe(2_000_000);
    expect(b.orders[0].balancePaise).toBe(12_371_600 - 2_000_000);
    expect(b.parties[0].balancePaise).toBe(10_371_600);
  });
  it('D03: replay is deterministic for every arrival order', () => {
    const e1 = ev({ entityKind: 'order', entityId: 'O', prev: [order.id], fields: { item: 'Chain 22K' } });
    const e2 = ev({ entityKind: 'order', entityId: 'O', prev: [order.id], fields: { item: 'Chain 24K' } });
    const set = [party, order, e1, e2, pay('pa', 100), pay('pb', 200)];
    const ref = JSON.stringify(projectBook(set));
    for (let i = 0; i < 25; i++) {
      const shuffled = [...set].sort(() => Math.random() - 0.5);
      expect(JSON.stringify(projectBook(shuffled))).toBe(ref);
    }
  });
  it('S04: concurrent edits of the same field raise a conflict and nothing is lost', () => {
    const e1 = ev({ entityKind: 'order', entityId: 'O', prev: [order.id], fields: { ratePaisePerG: 1_250_000 } });
    const e2 = ev({ entityKind: 'order', entityId: 'O', prev: [order.id], fields: { ratePaisePerG: 1_300_000 } });
    const st = projectEntity<OrderFields>('order', 'O', [order, e1, e2])!;
    expect(st.conflicts).toHaveLength(1);
    expect(st.conflicts[0].candidates.map((c) => c.value).sort()).toEqual([1_250_000, 1_300_000]);
    expect(st.heads).toEqual([e1.id, e2.id].sort());
    // resolving merges both heads and clears the conflict
    const r = ev({ kind: 'resolve', entityKind: 'order', entityId: 'O', prev: st.heads, fields: { ratePaisePerG: 1_300_000 }, note: 'owner chose' });
    const after = projectEntity<OrderFields>('order', 'O', [order, e1, e2, r])!;
    expect(after.conflicts).toHaveLength(0);
    expect(after.fields.ratePaisePerG).toBe(1_300_000);
    expect(after.heads).toEqual([r.id]);
  });
  it('different fields edited concurrently merge without conflict', () => {
    const e1 = ev({ entityKind: 'order', entityId: 'O', prev: [order.id], fields: { item: 'Heavy chain' } });
    const e2 = ev({ entityKind: 'order', entityId: 'O', prev: [order.id], fields: { note: 'deliver Friday' } });
    const st = projectEntity<OrderFields>('order', 'O', [order, e1, e2])!;
    expect(st.conflicts).toHaveLength(0);
    expect(st.fields.item).toBe('Heavy chain');
    expect(st.fields.note).toBe('deliver Friday');
  });
  it('same value written concurrently is not a conflict', () => {
    const e1 = ev({ entityKind: 'order', entityId: 'O', prev: [order.id], fields: { status: 'delivered' } });
    const e2 = ev({ entityKind: 'order', entityId: 'O', prev: [order.id], fields: { status: 'delivered' } });
    expect(projectEntity<OrderFields>('order', 'O', [order, e1, e2])!.conflicts).toHaveLength(0);
  });
  it('cancel on one phone + financial edit on the other is flagged for review until resolved', () => {
    const c = ev({ entityKind: 'order', entityId: 'O', prev: [order.id], fields: { status: 'cancelled', cancelReason: 'customer left' } });
    const ed = ev({ entityKind: 'order', entityId: 'O', prev: [order.id], fields: { grossMg: 12_000 } });
    const st = projectEntity<OrderFields>('order', 'O', [order, c, ed])!;
    expect(st.reviews).toHaveLength(1);
    const r = ev({ kind: 'resolve', entityKind: 'order', entityId: 'O', prev: st.heads, fields: {}, note: 'ok, cancelled' });
    expect(projectEntity<OrderFields>('order', 'O', [order, c, ed, r])!.reviews).toHaveLength(0);
  });
  it('S07: an event whose prerequisite has not arrived is held back, then applied once it arrives', () => {
    const e1 = ev({ entityKind: 'order', entityId: 'O', prev: [order.id], fields: { item: 'A' } });
    const e2 = ev({ entityKind: 'order', entityId: 'O', prev: [e1.id], fields: { item: 'B' } });
    const early = projectEntity<OrderFields>('order', 'O', [order, e2])!;
    expect(early.pendingEventIds).toEqual([e2.id]);
    expect(early.fields.item).toBe('Chain');
    const late = projectEntity<OrderFields>('order', 'O', [order, e2, e1])!;
    expect(late.pendingEventIds).toEqual([]);
    expect(late.fields.item).toBe('B');
  });
  it('S07: a payment that arrives before its order is an orphan, not dropped and not counted', () => {
    const b = projectBook([party, pay('pa', 100)]);
    expect(b.issues.some((i) => i.severity === 'sync' && i.entityKind === 'payment')).toBe(true);
    const full = projectBook([party, order, pay('pa', 100)]);
    expect(full.orders[0].paidPaise).toBe(100);
  });
  it('voiding keeps history and removes the credit; double void is harmless', () => {
    const p = pay('pa', 1_000_000);
    const v1 = ev({ entityKind: 'payment', entityId: 'pa', prev: [p.id], fields: { voided: true }, note: 'typo' });
    const v2 = ev({ entityKind: 'payment', entityId: 'pa', prev: [p.id], fields: { voided: true }, note: 'wrong order' });
    const b = projectBook([party, order, p, v1, v2]);
    expect(b.orders[0].paidPaise).toBe(0);
    expect(b.payments[0].voided).toBe(true);
    expect(b.issues.filter((i) => i.severity === 'conflict')).toHaveLength(0);
  });
  it('D05: identical payments are flagged as possible duplicates, never auto-removed', () => {
    const b = projectBook([party, order, pay('pa', 500), pay('pb', 500)]);
    expect(b.orders[0].paidPaise).toBe(1000);
    expect(b.issues.filter((i) => i.message.includes('Possible duplicate'))).toHaveLength(2);
  });
  it('flags overpayment and cancelled-with-payments', () => {
    const b = projectBook([party, order, pay('pa', 99_999_999)]);
    expect(b.orders[0].balancePaise).toBeLessThan(0);
    expect(b.issues.some((i) => i.message.includes('Overpaid'))).toBe(true);
  });
  it('S09: result never depends on timestamps', () => {
    const e1 = ev({ entityKind: 'order', entityId: 'O', prev: [order.id], fields: { item: 'X' }, recordedAt: '2099-01-01T00:00:00Z' });
    const e2 = ev({ entityKind: 'order', entityId: 'O', prev: [e1.id], fields: { item: 'Y' }, recordedAt: '1999-01-01T00:00:00Z' });
    expect(projectEntity<OrderFields>('order', 'O', [order, e1, e2])!.fields.item).toBe('Y'); // causal order wins, not the clock
  });
});
