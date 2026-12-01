import { useMemo, useState } from 'react';
import type { Ledger } from '../application/ledger';
import { todayIST } from '../application/ledger';
import { calcGoldPayment, calcOrder } from '../domain/calc';
import { formatGrams, formatINR, formatScaled, parseGramsToMg, parsePaise, parsePercentToBp } from '../domain/num';
import type { Book, OrderView, PartyView } from '../domain/project';
import type { PartyRole } from '../domain/types';
import { errMsg, Field, Sheet, toast } from './ui';

const PURITIES: [number, string][] = [[999, '24K'], [995, ''], [916, '22K'], [750, '18K'], [585, '14K']];

export function PartyForm({ ledger, initial, onClose, onSaved }: { ledger: Ledger; initial?: PartyView; onClose: () => void; onSaved?: (id: string) => void }) {
  const [name, setName] = useState(initial?.fields.name ?? '');
  const [phone, setPhone] = useState(initial?.fields.phone ?? '');
  const [role, setRole] = useState<PartyRole>(initial?.fields.role ?? 'customer');
  const [err, setErr] = useState('');
  const save = async () => {
    try {
      if (initial) {
        const set: Record<string, string | null> = {};
        if (name.trim() !== initial.fields.name) set.name = name.trim();
        if ((phone.trim() || null) !== initial.fields.phone) set.phone = phone.trim() || null;
        if (role !== initial.fields.role) set.role = role;
        if (Object.keys(set).length) await ledger.editParty(initial.id, set);
        onSaved?.(initial.id);
      } else onSaved?.(await ledger.createParty({ name, phone: phone.trim() || null, role }));
      onClose();
    } catch (e) { setErr(errMsg(e)); }
  };
  return (
    <Sheet title={initial ? 'Edit party' : 'New party'} onClose={onClose}>
      <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
      <Field label="Phone (optional)"><input value={phone} inputMode="tel" onChange={(e) => setPhone(e.target.value)} /></Field>
      <Field label="They are a…">
        <select value={role} onChange={(e) => setRole(e.target.value as PartyRole)}>
          <option value="customer">Customer</option><option value="supplier">Supplier</option><option value="both">Both</option>
        </select>
      </Field>
      {err && <div className="err">{err}</div>}
      <div className="btnrow" style={{ marginTop: 16 }}><button onClick={save}>Save</button></div>
    </Sheet>
  );
}

export function OrderForm({ ledger, book, initial, presetPartyId, onClose, onSaved }: { ledger: Ledger; book: Book; initial?: OrderView; presetPartyId?: string; onClose: () => void; onSaved?: (id: string) => void }) {
  const last = book.orders.slice().sort((a, b) => (a.fields.orderDate + a.id < b.fields.orderDate + b.id ? 1 : -1))[0];
  const f = initial?.fields;
  const [partyId, setPartyId] = useState(f?.partyId ?? presetPartyId ?? '');
  const [item, setItem] = useState(f?.item ?? '');
  const [gross, setGross] = useState(f ? formatScaled(f.grossMg, 3) : '');
  const [purity, setPurity] = useState(String(f?.purityPermille ?? last?.fields.purityPermille ?? 916));
  const [wastage, setWastage] = useState(f ? formatScaled(f.wastageBp, 2) : '0.00');
  const [making, setMaking] = useState(f ? formatScaled(f.makingPaisePerG, 2) : '0.00');
  const [rate, setRate] = useState(f ? formatScaled(f.ratePaisePerG, 2) : last ? formatScaled(last.fields.ratePaisePerG, 2) : '');
  const [date, setDate] = useState(f?.orderDate ?? todayIST());
  const [note, setNote] = useState(f?.note ?? '');
  const [err, setErr] = useState('');

  const parsed = useMemo(() => ({
    grossMg: parseGramsToMg(gross), purityPermille: /^\d+$/.test(purity) ? Number(purity) : null,
    wastageBp: parsePercentToBp(wastage), makingPaisePerG: parsePaise(making), ratePaisePerG: parsePaise(rate),
  }), [gross, purity, wastage, making, rate]);
  const preview = useMemo(() => {
    const p = parsed;
    if (p.grossMg && p.purityPermille && p.purityPermille <= 1000 && p.wastageBp !== null && p.makingPaisePerG !== null && p.ratePaisePerG) {
      try { return calcOrder({ grossMg: p.grossMg, purityPermille: p.purityPermille, wastageBp: p.wastageBp, makingPaisePerG: p.makingPaisePerG, ratePaisePerG: p.ratePaisePerG }); } catch { return null; }
    }
    return null;
  }, [parsed]);

  const save = async () => {
    try {
      const p = parsed;
      if (p.grossMg === null || p.purityPermille === null || p.wastageBp === null || p.makingPaisePerG === null || p.ratePaisePerG === null)
        throw new Error('Please check the weight, purity, wastage, making and rate. Use numbers only (weight up to 3 decimals, money up to 2).');
      const values = { partyId, item: item.trim(), orderDate: date, grossMg: p.grossMg, purityPermille: p.purityPermille, wastageBp: p.wastageBp, makingPaisePerG: p.makingPaisePerG, ratePaisePerG: p.ratePaisePerG, note: note.trim() || null };
      if (initial) {
        // Only changed fields are written, so two phones editing different things never collide.
        const set: Record<string, string | number | null> = {};
        for (const [k, v] of Object.entries(values)) if ((initial.fields as unknown as Record<string, unknown>)[k] !== v) set[k] = v;
        if (Object.keys(set).length) await ledger.editOrder(initial.id, set);
        onSaved?.(initial.id);
      } else {
        if (!partyId) throw new Error('Choose a party');
        const { note: n, ...rest } = values;
        onSaved?.(await ledger.createOrder({ ...rest, note: n }));
      }
      toast('Saved on this phone');
      onClose();
    } catch (e) { setErr(errMsg(e)); }
  };

  return (
    <Sheet title={initial ? 'Edit order' : 'New order'} onClose={onClose}>
      <Field label="Party">
        <select value={partyId} onChange={(e) => setPartyId(e.target.value)} disabled={!!initial}>
          <option value="">Choose…</option>
          {book.parties.map((p) => <option key={p.id} value={p.id}>{p.fields.name}</option>)}
        </select>
      </Field>
      <Field label="Item / description"><input value={item} onChange={(e) => setItem(e.target.value)} placeholder="e.g. Gold chain 22K" /></Field>
      <div className="grid2">
        <Field label="Gross weight (g)"><input value={gross} inputMode="decimal" onChange={(e) => setGross(e.target.value)} placeholder="0.000" /></Field>
        <Field label="Order date"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      </div>
      <Field label="Purity (parts per 1000)" hint="916 = 22K · 750 = 18K · 999 = 24K">
        <input value={purity} inputMode="numeric" onChange={(e) => setPurity(e.target.value)} />
        <div className="btnrow" style={{ marginTop: 6 }}>
          {PURITIES.map(([v, k]) => <button key={v} type="button" className={Number(purity) === v ? 'small' : 'small plain'} onClick={() => setPurity(String(v))}>{v}{k && ` · ${k}`}</button>)}
        </div>
      </Field>
      <div className="grid2">
        <Field label="Wastage (%)"><input value={wastage} inputMode="decimal" onChange={(e) => setWastage(e.target.value)} /></Field>
        <Field label="Making (₹ per g)"><input value={making} inputMode="decimal" onChange={(e) => setMaking(e.target.value)} /></Field>
      </div>
      <Field label="Gold rate booked (₹ per g)" hint="Stored with the order. Changing today's rate never changes old orders."><input value={rate} inputMode="decimal" onChange={(e) => setRate(e.target.value)} /></Field>
      <Field label="Note (optional)"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      {preview && (
        <div className="banner gold" style={{ marginTop: 14 }}>
          <b>Order total {formatINR(preview.totalPaise)}</b>
          <span className="small">Gold {formatINR(preview.goldValuePaise)} ({formatGrams(preview.chargeableFineMg)} fine) + making {formatINR(preview.makingPaise)}</span>
        </div>
      )}
      {err && <div className="err">{err}</div>}
      <div className="btnrow" style={{ marginTop: 16 }}><button onClick={save}>Save order</button></div>
    </Sheet>
  );
}

export function PaymentForm({ ledger, order, onClose }: { ledger: Ledger; order: OrderView; onClose: () => void }) {
  const [mode, setMode] = useState<'cash' | 'gold'>('cash');
  const [amount, setAmount] = useState('');
  const [gross, setGross] = useState('');
  const [purity, setPurity] = useState('916');
  const [rate, setRate] = useState(formatScaled(order.fields.ratePaisePerG, 2));
  const [date, setDate] = useState(todayIST());
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');

  const g = parseGramsToMg(gross), r = parsePaise(rate), pu = /^\d+$/.test(purity) ? Number(purity) : null;
  const goldPreview = mode === 'gold' && g && r && pu && pu <= 1000 ? calcGoldPayment({ grossMg: g, purityPermille: pu, ratePaisePerG: r }) : null;

  const save = async () => {
    try {
      if (mode === 'cash') {
        const a = parsePaise(amount);
        if (!a) throw new Error('Enter the amount received (₹, up to 2 decimals).');
        await ledger.recordPayment({ orderId: order.id, payDate: date, mode, amountPaise: a, grossMg: null, purityPermille: null, ratePaisePerG: null, note: note.trim() || null });
      } else {
        if (!g || !r || !pu) throw new Error('Enter gold weight, purity and the rate used to value it.');
        await ledger.recordPayment({ orderId: order.id, payDate: date, mode, amountPaise: null, grossMg: g, purityPermille: pu, ratePaisePerG: r, note: note.trim() || null });
      }
      toast('Payment saved on this phone');
      onClose();
    } catch (e) { setErr(errMsg(e)); }
  };

  return (
    <Sheet title="Add payment" onClose={onClose}>
      <p className="muted small">Balance now {formatINR(order.balancePaise)}</p>
      <div className="btnrow">
        <button className={mode === 'cash' ? '' : 'plain'} onClick={() => setMode('cash')}>Cash / bank</button>
        <button className={mode === 'gold' ? '' : 'plain'} onClick={() => setMode('gold')}>Gold given</button>
      </div>
      {mode === 'cash' ? (
        <Field label="Amount received (₹)"><input value={amount} inputMode="decimal" onChange={(e) => setAmount(e.target.value)} autoFocus placeholder="0.00" /></Field>
      ) : (
        <>
          <div className="grid2">
            <Field label="Gross weight (g)"><input value={gross} inputMode="decimal" onChange={(e) => setGross(e.target.value)} autoFocus placeholder="0.000" /></Field>
            <Field label="Purity (/1000)"><input value={purity} inputMode="numeric" onChange={(e) => setPurity(e.target.value)} /></Field>
          </div>
          <Field label="Rate used to value it (₹ per g)"><input value={rate} inputMode="decimal" onChange={(e) => setRate(e.target.value)} /></Field>
          {goldPreview && <div className="banner gold"><b>Credit {formatINR(goldPreview.creditPaise)}</b><span className="small">{formatGrams(goldPreview.fineMg)} fine gold received</span></div>}
        </>
      )}
      <Field label="Date"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      <Field label="Note (optional)"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      {err && <div className="err">{err}</div>}
      <div className="btnrow" style={{ marginTop: 16 }}><button onClick={save}>Save payment</button></div>
    </Sheet>
  );
}

export function ReasonSheet({ title, prompt, confirmLabel, onClose, onConfirm }: { title: string; prompt: string; confirmLabel: string; onClose: () => void; onConfirm: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  return (
    <Sheet title={title} onClose={onClose}>
      <Field label={prompt}><input value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
      <p className="muted small">Nothing is deleted. The original entry stays in the history.</p>
      {err && <div className="err">{err}</div>}
      <div className="btnrow" style={{ marginTop: 12 }}>
        <button className="danger" onClick={async () => { try { await onConfirm(reason); onClose(); } catch (e) { setErr(errMsg(e)); } }}>{confirmLabel}</button>
      </div>
    </Sheet>
  );
}
