// Exact arithmetic helpers. All authoritative math uses BigInt on integer minor units:
//   money  -> paise (1 INR = 100 paise)
//   weight -> milligrams (1 g = 1000 mg)
//   purity -> parts per thousand (916 = 22K, 999 = 24K)
// Stored values are plain JS integers, validated to be within the safe-integer range.

export const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);

/** Integer division of num/den (den > 0), rounding half away from zero. */
export function divRound(num: bigint, den: bigint): bigint {
  if (den <= 0n) throw new RangeError('divRound: denominator must be positive');
  const neg = num < 0n;
  const abs = neg ? -num : num;
  const q = (2n * abs + den) / (2n * den);
  return neg ? -q : q;
}

/** Convert a BigInt result back to a JS number, refusing anything outside the safe range. */
export function toSafe(n: bigint, label = 'value'): number {
  if (n > MAX_SAFE || n < -MAX_SAFE) throw new RangeError(`${label} is too large`);
  return Number(n);
}

export function isSafeInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v);
}

/** Parse a decimal string ("12.345") to an integer with `scale` decimal places. No floats involved. */
export function parseScaled(input: string, scale: number): number | null {
  const s = input.trim().replace(/,/g, '');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const [whole, frac = ''] = s.split('.');
  if (frac.length > scale) return null; // refuse silent truncation
  const digits = whole + frac.padEnd(scale, '0');
  const n = BigInt(digits);
  if (n > MAX_SAFE) return null;
  return Number(n);
}

export function formatScaled(n: number, scale: number): string {
  const neg = n < 0;
  const s = Math.abs(n).toString().padStart(scale + 1, '0');
  const whole = s.slice(0, s.length - scale);
  const frac = s.slice(s.length - scale);
  return `${neg ? '-' : ''}${whole}${scale ? '.' + frac : ''}`;
}

/** Indian digit grouping: 12,34,567 */
function groupIndian(whole: string): string {
  if (whole.length <= 3) return whole;
  const last3 = whole.slice(-3);
  const rest = whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${rest},${last3}`;
}

export function formatINR(paise: number, opts: { sign?: boolean } = {}): string {
  const neg = paise < 0;
  const abs = Math.abs(paise);
  const rupees = Math.trunc(abs / 100).toString();
  const p = (abs % 100).toString().padStart(2, '0');
  const body = `₹${groupIndian(rupees)}.${p}`;
  if (neg) return `−${body}`;
  return opts.sign && paise > 0 ? `+${body}` : body;
}

export const parsePaise = (s: string) => parseScaled(s, 2);
export const parseGramsToMg = (s: string) => parseScaled(s, 3);
export const formatGrams = (mg: number) => `${formatScaled(mg, 3)} g`;
export const parsePercentToBp = (s: string) => parseScaled(s, 2); // "8.5" -> 850 (basis points of a percent*100)
export const formatPercentBp = (bp: number) => `${formatScaled(bp, 2)}%`;
