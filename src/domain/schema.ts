import type { EntityKind, LedgerEvent, Scalar } from './types';
import { isSafeInt } from './num';

type Check = (v: Scalar) => string | null;

const str = (max = 200, required = false): Check => (v) => {
  if (v === null) return required ? 'is required' : null;
  if (typeof v !== 'string') return 'must be text';
  if (required && v.trim() === '') return 'is required';
  if (v.length > max) return `must be at most ${max} characters`;
  return null;
};
const int = (min: number, max: number): Check => (v) =>
  isSafeInt(v) && v >= min && v <= max ? null : `must be a whole number between ${min} and ${max}`;
const intOrNull = (min: number, max: number): Check => (v) => (v === null ? null : int(min, max)(v));
const oneOf = (...allowed: string[]): Check => (v) =>
  typeof v === 'string' && allowed.includes(v) ? null : `must be one of ${allowed.join(', ')}`;
const bool: Check = (v) => (typeof v === 'boolean' ? null : 'must be true/false');
const date: Check = (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return 'must be a date (YYYY-MM-DD)';
  const d = new Date(v + 'T00:00:00Z');
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? 'is not a real date' : null;
};
const id: Check = (v) => (typeof v === 'string' && v.length > 0 && v.length <= 64 ? null : 'is required');

const MAX_MG = 1_000_000_000; // 1,000 kg
const MAX_PAISE = 1_000_000_000_000_000; // ₹10 trillion

export const FIELD_CHECKS: Record<EntityKind, Record<string, Check>> = {
  party: {
    name: str(120, true),
    phone: str(30),
    role: oneOf('customer', 'supplier', 'both'),
    note: str(500),
  },
  order: {
    partyId: id,
    orderDate: date,
    item: str(200, true),
    grossMg: int(1, MAX_MG),
    purityPermille: int(1, 1000),
    wastageBp: int(0, 10000),
    makingPaisePerG: int(0, MAX_PAISE),
    ratePaisePerG: int(1, MAX_PAISE),
    status: oneOf('open', 'delivered', 'cancelled'),
    cancelReason: str(300),
    note: str(500),
  },
  payment: {
    orderId: id,
    payDate: date,
    mode: oneOf('cash', 'gold'),
    amountPaise: intOrNull(1, MAX_PAISE),
    grossMg: intOrNull(1, MAX_MG),
    purityPermille: intOrNull(1, 1000),
    ratePaisePerG: intOrNull(1, MAX_PAISE),
    note: str(500),
    voided: bool,
  },
};

export const REQUIRED_ON_CREATE: Record<EntityKind, string[]> = {
  party: ['name', 'role'],
  order: ['partyId', 'orderDate', 'item', 'grossMg', 'purityPermille', 'wastageBp', 'makingPaisePerG', 'ratePaisePerG', 'status'],
  payment: ['orderId', 'payDate', 'mode'],
};

/** Returns a list of problems (empty = valid). Unknown fields are tolerated (forward compatibility). */
export function validateFields(kind: EntityKind, fields: Record<string, Scalar>, create: boolean): string[] {
  const problems: string[] = [];
  const checks = FIELD_CHECKS[kind];
  for (const [k, v] of Object.entries(fields)) {
    const c = checks[k];
    if (!c) {
      if (!['string', 'number', 'boolean'].includes(typeof v) && v !== null) problems.push(`${k}: unsupported value`);
      continue;
    }
    const e = c(v);
    if (e) problems.push(`${k} ${e}`);
  }
  if (create) {
    for (const k of REQUIRED_ON_CREATE[kind]) if (!(k in fields)) problems.push(`${k} is required`);
    if (kind === 'payment') {
      if (fields.mode === 'cash' && !isSafeInt(fields.amountPaise)) problems.push('amountPaise is required for cash');
      if (fields.mode === 'gold') {
        for (const k of ['grossMg', 'purityPermille', 'ratePaisePerG'])
          if (!isSafeInt(fields[k])) problems.push(`${k} is required for gold payments`);
      }
    }
  }
  return problems;
}

/** Structural validation for events arriving from the cloud / a backup. */
export function validateEventShape(e: unknown): e is LedgerEvent {
  if (!e || typeof e !== 'object') return false;
  const x = e as Record<string, unknown>;
  return (
    x.v === 1 &&
    typeof x.id === 'string' &&
    ['create', 'set', 'resolve'].includes(x.kind as string) &&
    ['party', 'order', 'payment'].includes(x.entityKind as string) &&
    typeof x.entityId === 'string' &&
    typeof x.deviceId === 'string' &&
    typeof x.recordedAt === 'string' &&
    Array.isArray(x.prev) &&
    (x.prev as unknown[]).every((p) => typeof p === 'string') &&
    !!x.fields &&
    typeof x.fields === 'object' &&
    typeof x.action === 'string'
  );
}
