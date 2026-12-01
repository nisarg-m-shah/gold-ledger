export type Scalar = string | number | boolean | null;
export type EntityKind = 'party' | 'order' | 'payment';

/**
 * Every change to the books is one immutable LedgerEvent.
 *  - create : first event of an entity (prev = [])
 *  - set    : sets one or more fields; `prev` = the entity's heads as seen by the author
 *  - resolve: a set whose prev merges every competing head, used to settle a conflict/review
 * Adding a new business field later needs no migration: it is simply a new key in `fields`.
 */
export interface LedgerEvent {
  v: 1;
  id: string;
  kind: 'create' | 'set' | 'resolve';
  entityKind: EntityKind;
  entityId: string;
  deviceId: string;
  /** Audit/display only. Never used to order or resolve anything. */
  recordedAt: string;
  prev: string[];
  fields: Record<string, Scalar>;
  /** Human reason (void/cancel/resolve). */
  note?: string;
  /** Display label, e.g. "payment.void". Not used by the projection. */
  action: string;
}

// ---- Guessed business model (to be corrected after the owner sees the prototype) ----

export type PartyRole = 'customer' | 'supplier' | 'both';
export type OrderStatus = 'open' | 'delivered' | 'cancelled';
export type PayMode = 'cash' | 'gold';

export interface PartyFields {
  name: string;
  phone: string | null;
  role: PartyRole;
  note: string | null;
}

export interface OrderFields {
  partyId: string;
  orderDate: string; // business date, YYYY-MM-DD (Asia/Kolkata)
  item: string;
  grossMg: number;
  purityPermille: number;
  wastageBp: number; // percent * 100 of fine weight (8.00% = 800)
  makingPaisePerG: number;
  ratePaisePerG: number; // gold rate booked on this order
  status: OrderStatus;
  cancelReason: string | null;
  note: string | null;
}

export interface PaymentFields {
  orderId: string;
  payDate: string;
  mode: PayMode;
  amountPaise: number | null; // cash
  grossMg: number | null; // gold
  purityPermille: number | null;
  ratePaisePerG: number | null; // rate used to value the gold received
  note: string | null;
  voided: boolean;
}

export const FINANCIAL_ORDER_FIELDS = [
  'partyId',
  'grossMg',
  'purityPermille',
  'wastageBp',
  'makingPaisePerG',
  'ratePaisePerG',
] as const;
