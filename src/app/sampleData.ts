import type { Ledger } from '../application/ledger';
import { todayIST } from '../application/ledger';

/** Synthetic records only, so the owner can see a populated app. Never real data. */
export async function loadSample(l: Ledger) {
  const d = todayIST();
  const ramesh = await l.createParty({ name: 'Ramesh Jewellers', role: 'customer', phone: '98200 00001' });
  const sunita = await l.createParty({ name: 'Sunita Bullion (supplier)', role: 'supplier', phone: '98200 00002' });
  const asha = await l.createParty({ name: 'Asha Ornaments', role: 'customer' });
  const o1 = await l.createOrder({ partyId: ramesh, orderDate: d, item: 'Gold chain 22K', grossMg: 25_500, purityPermille: 916, wastageBp: 800, makingPaisePerG: 45_000, ratePaisePerG: 1_250_000 });
  const o2 = await l.createOrder({ partyId: ramesh, orderDate: d, item: '2 bangles', grossMg: 40_250, purityPermille: 916, wastageBp: 650, makingPaisePerG: 40_000, ratePaisePerG: 1_250_000 });
  const o3 = await l.createOrder({ partyId: asha, orderDate: d, item: 'Mangalsutra 18K', grossMg: 12_800, purityPermille: 750, wastageBp: 1000, makingPaisePerG: 60_000, ratePaisePerG: 1_250_000 });
  await l.createOrder({ partyId: sunita, orderDate: d, item: 'Bar purchase 24K', grossMg: 100_000, purityPermille: 999, wastageBp: 0, makingPaisePerG: 0, ratePaisePerG: 1_245_000 });
  await l.recordPayment({ orderId: o1, payDate: d, mode: 'cash', amountPaise: 15_000_000, grossMg: null, purityPermille: null, ratePaisePerG: null });
  await l.recordPayment({ orderId: o2, payDate: d, mode: 'gold', amountPaise: null, grossMg: 20_000, purityPermille: 916, ratePaisePerG: 1_250_000, note: 'Old ornaments given' });
  await l.setOrderStatus(o3, 'delivered');
}
