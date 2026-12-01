import { Back } from './ui';

export function About() {
  return (
    <>
      <Back to="/settings" label="Settings" />
      <h1>About this prototype</h1>
      <p className="muted">This is a first guess at how your business works, built so you can tell us what is wrong. Nothing here is final. Please try it with made-up numbers.</p>

      <h3>What we assumed (please correct)</h3>
      <div className="card"><ol style={{ margin: 0, paddingLeft: 20 }} className="stack">
        <li><b>Parties</b>: customers and suppliers, each with a running balance in rupees.</li>
        <li><b>An order</b> is one item: gross weight, purity (916 = 22K), wastage %, making charge per gram, and the gold rate booked that day.</li>
        <li><b>Price</b> = fine gold × (1 + wastage) × rate, plus gross weight × making rate. No GST yet.</li>
        <li><b>Payments</b> are cash or gold. Gold received is valued at a rate you type, and credited in rupees.</li>
        <li><b>Mistakes</b> are never deleted. A wrong payment is voided with a reason, an order is cancelled with a reason.</li>
        <li>Balances are kept in <b>rupees</b> only. Some businesses keep them in <b>grams of gold</b> too.</li>
      </ol></div>

      <h3>Questions for you</h3>
      <div className="card"><ol style={{ margin: 0, paddingLeft: 20 }} className="stack">
        <li>Is one order usually one item, or many items on one bill?</li>
        <li>Do you track what a party owes in <b>rupees</b>, in <b>grams of gold</b>, or both?</li>
        <li>Is the gold rate fixed per order, or fixed later (at payment or delivery)?</li>
        <li>Do you also record stock, expenses, or GST invoices in Excel?</li>
        <li>Which screen would you open most? Which Excel sheet or report do you check every day?</li>
        <li>Do you ever enter things on both phones while offline?</li>
      </ol></div>
      <p className="muted small" style={{ marginTop: 16 }}>Your records are locked with a key that only you hold. The cloud copy cannot be read without the encryption key unlocked by your password or emergency recovery key.</p>
    </>
  );
}
