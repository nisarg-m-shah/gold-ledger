import { divRound, toSafe } from './num';

// GUESSED pricing model (see docs/DESIGN.md). Every formula rounds exactly once, at the end.
//   fine weight        = gross * purity / 1000
//   chargeable fine    = fine * (1 + wastage%)
//   gold value         = chargeable fine (g) * booked rate (₹/g)
//   making charge      = gross (g) * making (₹/g)
//   order total        = gold value + making      (no GST: needs accountant review)

export interface OrderInputs {
  grossMg: number;
  purityPermille: number;
  wastageBp: number;
  makingPaisePerG: number;
  ratePaisePerG: number;
}

export interface OrderCalc {
  fineMg: number;
  chargeableFineMg: number;
  goldValuePaise: number;
  makingPaise: number;
  totalPaise: number;
}

export function calcOrder(i: OrderInputs): OrderCalc {
  const gross = BigInt(i.grossMg);
  const purity = BigInt(i.purityPermille);
  const wastage = BigInt(i.wastageBp);
  const making = BigInt(i.makingPaisePerG);
  const rate = BigInt(i.ratePaisePerG);

  const fine = divRound(gross * purity, 1000n);
  const chargeable = divRound(gross * purity * (10000n + wastage), 1000n * 10000n);
  const goldValue = divRound(chargeable * rate, 1000n);
  const makingAmt = divRound(gross * making, 1000n);

  return {
    fineMg: toSafe(fine, 'fine weight'),
    chargeableFineMg: toSafe(chargeable, 'chargeable weight'),
    goldValuePaise: toSafe(goldValue, 'gold value'),
    makingPaise: toSafe(makingAmt, 'making charge'),
    totalPaise: toSafe(goldValue + makingAmt, 'order total'),
  };
}

export interface GoldPaymentInputs {
  grossMg: number;
  purityPermille: number;
  ratePaisePerG: number;
}

export function calcGoldPayment(i: GoldPaymentInputs): { fineMg: number; creditPaise: number } {
  const gross = BigInt(i.grossMg);
  const purity = BigInt(i.purityPermille);
  const rate = BigInt(i.ratePaisePerG);
  return {
    fineMg: toSafe(divRound(gross * purity, 1000n), 'fine weight'),
    creditPaise: toSafe(divRound(gross * purity * rate, 1000n * 1000n), 'gold credit'),
  };
}
