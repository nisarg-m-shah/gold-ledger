import { useState } from 'react';
import { formatGrams, formatINR, formatPercentBp } from '../domain/num';
import type { Book, OrderView, PartyView } from '../domain/project';
import type { LedgerEvent } from '../domain/types';
import type { Runtime } from '../app/runtime';
import { loadSample } from '../app/sampleData';
import { OrderForm, PartyForm, PaymentForm, ReasonSheet } from './Forms';
import { Back, errMsg, shortDevice, toast, when } from './ui';
import { Icon } from './Icons';

const go = (to: string) => { location.hash = to; };
const Balance = ({ paise, big }: { paise: number; big?: boolean }) => (
  <span className={`num ${paise > 0 ? 'pos' : paise < 0 ? 'neg' : 'muted'}`} style={big ? { fontSize: '1.5rem', fontWeight: 700 } : { fontWeight: 650 }}>{formatINR(paise)}</span>
);
const statusPill = (o: OrderView) => <span className={`pill ${o.fields.status === 'cancelled' ? 'bad' : o.fields.status === 'delivered' ? 'ok' : ''}`}>{o.fields.status}</span>;

export function Home({ book, rt, backupBanner }: { book: Book; rt: Runtime; backupBanner: React.ReactNode }) {
  const [partySheet, setPartySheet] = useState(false);
  const [orderSheet, setOrderSheet] = useState(false);
  const top = book.parties.filter((p) => p.balancePaise > 0).sort((a, b) => b.balancePaise - a.balancePaise).slice(0, 5);
  const recent = book.orders.slice().sort((a, b) => (a.state.updatedAt < b.state.updatedAt ? 1 : -1)).slice(0, 5);
  const attention = book.issues;
  const openOrders = book.orders.filter(o => o.fields.status === 'open').length;
  return (
    <div className="home-page">
      <div className="page-intro"><div className="eyebrow">YOUR BUSINESS AT A GLANCE</div><h1>Overview<span className="gold-period">.</span></h1><p className="muted">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</p></div>
      <section className="hero balance-hero" aria-label="Outstanding balances">
        <div className="hero-art" aria-hidden="true"><i/><i/><i/></div>
        <div className="hero-top"><span className="hero-label">Parties owe you</span><span className="hero-icon"><Icon name="ledger"/></span></div>
        <div className="big num">{formatINR(book.totalOutstandingPaise)}</div>
        <div className="hero-footer"><span>You owe parties</span><strong className="num">{formatINR(book.totalOwedByUsPaise)}</strong></div>
      </section>
      <div className="quick-actions">
        <button className="action-primary" onClick={() => (book.parties.length ? setOrderSheet(true) : setPartySheet(true))}><Icon name="plus"/>New order<Icon name="chevron" className="action-arrow"/></button>
        <button className="action-secondary" onClick={() => setPartySheet(true)}><Icon name="personPlus"/>New party</button>
      </div>
      <div className="overview-strip"><div><Icon name="parties"/><div><span>Parties</span><strong>{book.parties.length}</strong></div></div><div><Icon name="order"/><div><span>Open orders</span><strong>{openOrders}</strong></div></div><div><Icon name="check"/><div><span>Delivered</span><strong>{book.orders.filter(o => o.fields.status === 'delivered').length}</strong></div></div></div>
      {attention.length > 0 && (
        <div className={`banner ${attention.some((i) => i.severity === 'conflict') ? 'bad' : ''}`} onClick={() => go('/issues')} style={{ cursor: 'pointer' }}>
          <b>{attention.length} thing{attention.length > 1 ? 's' : ''} need a look</b><span className="small">{attention[0].message}</span>
        </div>
      )}
      {backupBanner}
      {book.parties.length === 0 && (
        <div className="empty-state">
          <span className="empty-icon"><Icon name="ledger" width="28" height="28"/></span><h2>Nothing here yet</h2>
          <p className="muted">Add a party and an order, or explore with fictional records first.</p>
          <button className="plain" onClick={async () => { try { await loadSample(rt.ledger); toast('Sample records added'); } catch (e) { toast(errMsg(e)); } }}>Load sample records</button>
        </div>
      )}
      <div className="dashboard-lists">
        {top.length > 0 && <section className="ledger-section"><div className="section-heading"><h2>Biggest balances</h2><a href="#/parties">All parties <Icon name="chevron"/></a></div><div className="list ledger-list">{top.map((p) => <PartyRow key={p.id} p={p} />)}</div></section>}
        {recent.length > 0 && <section className="ledger-section"><div className="section-heading"><h2>Recent orders</h2><span className="muted small">Latest activity</span></div><div className="list ledger-list">{recent.map((o) => <OrderRow key={o.id} o={o} book={book} />)}</div></section>}
      </div>
      {partySheet && <PartyForm ledger={rt.ledger} onClose={() => setPartySheet(false)} onSaved={(id) => go(`/party/${id}`)} />}
      {orderSheet && <OrderForm ledger={rt.ledger} book={book} onClose={() => setOrderSheet(false)} onSaved={(id) => go(`/order/${id}`)} />}
    </div>
  );
}

function PartyRow({ p }: { p: PartyView }) {
  return (
    <a className="card tap ledger-row" href={`#/party/${p.id}`}>
      <span className="avatar">{p.fields.name.trim().split(/\s+/).slice(0,2).map(w=>w[0]?.toUpperCase()).join('')}</span>
      <div className="grow"><b>{p.fields.name}</b><div className="muted small">{p.orders.length} order{p.orders.length === 1 ? '' : 's'} · {p.fields.role}</div></div>
      <Balance paise={p.balancePaise} /><Icon name="chevron" className="row-chevron"/>
    </a>
  );
}
function OrderRow({ o, book }: { o: OrderView; book: Book }) {
  const party = book.parties.find((p) => p.id === o.fields.partyId);
  return (
    <a className="card tap ledger-row order-row" href={`#/order/${o.id}`}>
      <span className="avatar order-avatar"><Icon name="order"/></span><div className="grow"><div className="row between"><b>{o.fields.item}</b></div><div className="muted small">{party?.fields.name} · {o.fields.orderDate}</div></div>
      <div className="row-value"><Balance paise={o.balancePaise}/>{statusPill(o)}</div><Icon name="chevron" className="row-chevron"/>
    </a>
  );
}

export function Parties({ book, rt }: { book: Book; rt: Runtime }) {
  const [q, setQ] = useState('');
  const [sheet, setSheet] = useState(false);
  const list = book.parties.filter((p) => p.fields.name.toLowerCase().includes(q.toLowerCase())).sort((a, b) => b.balancePaise - a.balancePaise || a.fields.name.localeCompare(b.fields.name));
  return (
    <>
      <div className="page-intro"><div className="eyebrow">CONTACTS & BALANCES</div><div className="row between"><h1>Parties<span className="gold-period">.</span></h1><button className="small" onClick={() => setSheet(true)}><Icon name="plus"/>New</button></div><p className="muted">{book.parties.length} in your books</p></div>
      <div className="search-box"><Icon name="search"/><input aria-label="Search parties" placeholder="Search parties" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <div className="list ledger-list">{list.map((p) => <PartyRow key={p.id} p={p} />)}</div>
      {list.length === 0 && <p className="muted empty-state">{q ? 'No matching parties.' : 'No parties yet.'}</p>}
      {sheet && <PartyForm ledger={rt.ledger} onClose={() => setSheet(false)} onSaved={(id) => go(`/party/${id}`)} />}
    </>
  );
}

export function PartyPage({ id, book, rt }: { id: string; book: Book; rt: Runtime }) {
  const p = book.parties.find((x) => x.id === id);
  const [edit, setEdit] = useState(false);
  const [newOrder, setNewOrder] = useState(false);
  if (!p) return <><Back to="/parties" /><p className="muted">This party is not on this phone (yet).</p></>;
  return (
    <>
      <Back to="/parties" label="Parties" />
      <div className="row between"><h1>{p.fields.name}</h1><button className="plain small" onClick={() => setEdit(true)}>Edit</button></div>
      <p className="muted small">{p.fields.role}{p.fields.phone ? ` · ${p.fields.phone}` : ''}</p>
      <div className="hero detail-hero"><div className="hero-label">{p.balancePaise < 0 ? 'You owe them' : 'They owe you'}</div><div className="big num">{formatINR(Math.abs(p.balancePaise))}</div></div>
      <div className="btnrow" style={{ marginTop: 12 }}><button onClick={() => setNewOrder(true)}>＋ New order</button></div>
      <h3>Orders</h3>
      <div className="list ledger-list">{p.orders.map((o) => <OrderRow key={o.id} o={o} book={book} />)}</div>
      {p.orders.length === 0 && <p className="muted">No orders yet.</p>}
      {edit && <PartyForm ledger={rt.ledger} initial={p} onClose={() => setEdit(false)} />}
      {newOrder && <OrderForm ledger={rt.ledger} book={book} presetPartyId={p.id} onClose={() => setNewOrder(false)} onSaved={(oid) => go(`/order/${oid}`)} />}
    </>
  );
}

export function OrderPage({ id, book, rt, events }: { id: string; book: Book; rt: Runtime; events: LedgerEvent[] }) {
  const o = book.orders.find((x) => x.id === id);
  const [sheet, setSheet] = useState<null | 'pay' | 'edit' | 'cancel' | { void: string }>(null);
  if (!o) return <><Back to="/" /><p className="muted">This order is not on this phone (yet).</p></>;
  const party = book.parties.find((p) => p.id === o.fields.partyId);
  const c = o.calc;
  const f = o.fields;
  const L = rt.ledger;
  const ids = new Set([o.id, ...o.payments.map((p) => p.id)]);
  const history = events.filter((e) => ids.has(e.entityId)).sort((a, b) => (a.recordedAt < b.recordedAt ? 1 : -1));
  const run = async (fn: () => Promise<unknown>, msg: string) => { try { await fn(); toast(msg); } catch (e) { toast(errMsg(e)); } };

  return (
    <>
      <Back to={party ? `/party/${party.id}` : '/'} label={party?.fields.name ?? 'Back'} />
      <div className="row between"><h1>{f.item}</h1>{statusPill(o)}</div>
      <p className="muted small">{party?.fields.name} · {f.orderDate}{f.note ? ` · ${f.note}` : ''}</p>

      {o.state.conflicts.map((cf) => (
        <div key={cf.field} className="banner bad">
          <b>Two phones changed “{cf.field}” differently</b>
          <span className="small">Pick the right one. Nothing is lost either way.</span>
          <div className="btnrow">
            {cf.candidates.map((cand) => (
              <button key={cand.eventId} className="small" onClick={() => run(() => L.resolve('order', o.id, { [cf.field]: cand.value }, `Chose ${shortDevice(cand.deviceId, rt.session.deviceId)}'s value`), 'Resolved')}>
                {fmtField(cf.field, cand.value)} <span style={{ opacity: .8, fontWeight: 400 }}>({shortDevice(cand.deviceId, rt.session.deviceId)})</span>
              </button>
            ))}
          </div>
        </div>
      ))}
      {o.state.reviews.map((r) => (
        <div key={r.eventIds.join()} className="banner bad">
          <b>{r.message}</b>
          <span className="small">Decide what should stand.</span>
          <div className="btnrow">
            <button className="small" onClick={() => run(() => L.resolve('order', o.id, {}, 'Reviewed: keep as is'), 'Marked reviewed')}>Keep as it is</button>
            <button className="small plain" onClick={() => run(() => L.resolve('order', o.id, { status: 'open', cancelReason: null }, 'Reviewed: restored'), 'Order restored')}>Restore order</button>
          </div>
        </div>
      ))}
      {o.problems.map((p) => <div key={p} className="banner">{p}</div>)}

      <div className="hero detail-hero"><div className="hero-label">{o.balancePaise < 0 ? 'Credit balance' : 'Outstanding balance'}</div><div className="big num">{formatINR(Math.abs(o.balancePaise))}</div><div className="hero-footer"><span>Paid</span><strong>{formatINR(o.paidPaise)}</strong></div></div>
      <div className="card calculation-card" style={{ marginTop: 12 }}>
        <div className="eyebrow">ORDER BREAKDOWN</div>
        {c ? (
          <table className="calc"><tbody>
            <tr><td>Gross weight</td><td>{formatGrams(f.grossMg)}</td></tr>
            <tr><td>Purity</td><td>{f.purityPermille}/1000</td></tr>
            <tr><td>Fine gold</td><td>{formatGrams(c.fineMg)}</td></tr>
            <tr><td>Wastage {formatPercentBp(f.wastageBp)} → chargeable fine</td><td>{formatGrams(c.chargeableFineMg)}</td></tr>
            <tr><td>Rate booked</td><td>{formatINR(f.ratePaisePerG)}/g</td></tr>
            <tr><td>Gold value</td><td>{formatINR(c.goldValuePaise)}</td></tr>
            <tr><td>Making {formatINR(f.makingPaisePerG)}/g</td><td>{formatINR(c.makingPaise)}</td></tr>
            <tr className="total"><td>Order total{f.status === 'cancelled' ? ' (cancelled → 0)' : ''}</td><td>{formatINR(o.effectiveTotalPaise)}</td></tr>
            <tr><td>Paid</td><td>{formatINR(o.paidPaise)}</td></tr>
            <tr className="total"><td>Balance</td><td><Balance paise={o.balancePaise} /></td></tr>
          </tbody></table>
        ) : <p className="muted">Details incomplete.</p>}
      </div>

      <div className="btnrow" style={{ marginTop: 12 }}>
        <button onClick={() => setSheet('pay')} disabled={f.status === 'cancelled'}>＋ Add payment</button>
        <button className="plain" onClick={() => setSheet('edit')}>Edit</button>
      </div>
      <div className="btnrow" style={{ marginTop: 8 }}>
        {f.status === 'open' && <button className="plain" onClick={() => run(() => L.setOrderStatus(o.id, 'delivered'), 'Marked delivered')}>Mark delivered</button>}
        {f.status === 'delivered' && <button className="plain" onClick={() => run(() => L.setOrderStatus(o.id, 'open'), 'Reopened')}>Reopen</button>}
        {f.status === 'cancelled' && <button className="plain" onClick={() => run(() => L.setOrderStatus(o.id, 'open'), 'Order restored')}>Restore order</button>}
        {f.status !== 'cancelled' && <button className="ghost" onClick={() => setSheet('cancel')}>Cancel order</button>}
      </div>
      {f.status === 'cancelled' && f.cancelReason && <p className="muted small">Cancelled: {f.cancelReason}</p>}

      <h3>Payments</h3>
      <div className="list">
        {o.payments.map((p) => (
          <div key={p.id} className="card" style={p.voided ? { opacity: .55 } : undefined}>
            <div className="row between">
              <b className="num" style={p.voided ? { textDecoration: 'line-through' } : undefined}>{formatINR(p.creditPaise)}</b>
              <span className="muted small">{p.fields.payDate} · {p.fields.mode === 'gold' ? `gold ${formatGrams(p.fields.grossMg ?? 0)} @${p.fields.purityPermille}` : 'cash'}</span>
            </div>
            {p.fields.note && <div className="small muted">{p.fields.note}</div>}
            {p.voided && <div className="small pos">Voided{p.voidNotes.length ? `: ${p.voidNotes[0]}` : ''}</div>}
            {p.possibleDuplicate && <div className="small" style={{ color: 'var(--warn)' }}>Possible duplicate</div>}
            {!p.voided && <button className="ghost small" style={{ marginTop: 8 }} onClick={() => setSheet({ void: p.id })}>Void</button>}
          </div>
        ))}
        {o.payments.length === 0 && <p className="muted">No payments yet.</p>}
      </div>

      <details style={{ marginTop: 16 }}><summary>History ({history.length})</summary>
        <ul className="hist">
          {history.map((e) => (
            <li key={e.id}><b>{e.action}</b> · {when(e.recordedAt)} · {shortDevice(e.deviceId, rt.session.deviceId)}<div className="muted">{Object.keys(e.fields).join(', ') || '—'}{e.note ? ` — ${e.note}` : ''}</div></li>
          ))}
        </ul>
      </details>

      {sheet === 'pay' && <PaymentForm ledger={L} order={o} onClose={() => setSheet(null)} />}
      {sheet === 'edit' && <OrderForm ledger={L} book={book} initial={o} onClose={() => setSheet(null)} />}
      {sheet === 'cancel' && <ReasonSheet title="Cancel order" prompt="Why is it cancelled?" confirmLabel="Cancel this order" onClose={() => setSheet(null)} onConfirm={(r) => L.cancelOrder(o.id, r).then(() => toast('Order cancelled'))} />}
      {sheet && typeof sheet === 'object' && <ReasonSheet title="Void payment" prompt="Why void this payment?" confirmLabel="Void payment" onClose={() => setSheet(null)} onConfirm={(r) => L.voidPayment((sheet as { void: string }).void, r).then(() => toast('Payment voided'))} />}
    </>
  );
}

function fmtField(field: string, v: unknown): string {
  if (typeof v === 'number') {
    if (field.endsWith('PaisePerG')) return `${formatINR(v)}/g`;
    if (field === 'grossMg') return formatGrams(v);
    if (field === 'wastageBp') return formatPercentBp(v);
  }
  return String(v);
}

export function Issues({ book }: { book: Book }) {
  const target = (i: Book['issues'][number]) => {
    if (i.entityKind === 'party') return `/party/${i.entityId}`;
    if (i.entityKind === 'order') return `/order/${i.entityId}`;
    const pay = book.payments.find((p) => p.id === i.entityId);
    return pay ? `/order/${pay.fields.orderId}` : '/';
  };
  return (
    <>
      <Back to="/" label="Home" />
      <h1>Needs a look</h1>
      <div className="list">
        {book.issues.map((i, k) => (
          <div key={k} className="card tap" onClick={() => go(target(i))}>
            <span className={`pill ${i.severity === 'conflict' ? 'bad' : i.severity === 'sync' ? '' : 'warn'}`}>{i.severity}</span>
            <p style={{ margin: '6px 0 0' }}>{i.message}</p>
          </div>
        ))}
      </div>
      {book.issues.length === 0 && <p className="muted">Everything looks fine.</p>}
    </>
  );
}
