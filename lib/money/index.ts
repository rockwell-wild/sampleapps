/**
 * Money in integer minor units (e.g. cents). No floats anywhere in price math.
 * Percentages are integer basis points (1 bp = 0.01%). Rounding: half away from zero.
 */

export const CURRENCIES = ["USD", "EUR", "GBP", "JPY"] as const;
export type Currency = (typeof CURRENCIES)[number];

export const EXPONENT: Record<Currency, number> = { USD: 2, EUR: 2, GBP: 2, JPY: 0 };

export const BPS = 10_000;

function assertSafe(n: bigint): number {
  if (n > BigInt(Number.MAX_SAFE_INTEGER) || n < BigInt(-Number.MAX_SAFE_INTEGER)) {
    throw new RangeError("Money overflow");
  }
  return Number(n);
}

/** round(a * n / d), half away from zero, exact via BigInt. */
export function mulDiv(a: number, n: number, d: number): number {
  if (!Number.isInteger(a) || !Number.isInteger(n) || !Number.isInteger(d)) {
    throw new TypeError("mulDiv requires integers");
  }
  if (d === 0) throw new RangeError("Division by zero");
  const neg = (a < 0 !== n < 0) !== d < 0;
  const A = BigInt(Math.abs(a)) * BigInt(Math.abs(n));
  const D = BigInt(Math.abs(d));
  const q = (2n * A + D) / (2n * D);
  return assertSafe(neg ? -q : q);
}

/** amount * bps / 10000, rounded. */
export function pct(amount: number, bps: number): number {
  return mulDiv(amount, bps, BPS);
}

/** Margin in bps of price: (price - cost) / price. Null when price <= 0. */
export function marginBps(price: number, cost: number): number | null {
  if (price <= 0) return null;
  return mulDiv(price - cost, BPS, price);
}

/**
 * Split `total` across `weights` proportionally using the largest-remainder method.
 * The parts always sum exactly to `total`. Ties go to the earliest index.
 * Zero total weight splits evenly.
 */
export function allocate(total: number, weights: readonly number[]): number[] {
  if (weights.length === 0) return [];
  if (!Number.isInteger(total)) throw new TypeError("total must be an integer");
  if (weights.some((w) => !Number.isInteger(w) || w < 0)) {
    throw new RangeError("weights must be non-negative integers");
  }
  const sumW = weights.reduce((a, b) => a + b, 0);
  const w = sumW === 0 ? weights.map(() => 1) : weights;
  const denom = sumW === 0 ? weights.length : sumW;
  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  const shares = w.map((x) => (BigInt(abs) * BigInt(x)) / BigInt(denom));
  const rema = w.map((x, i) => ({ i, r: (BigInt(abs) * BigInt(x)) % BigInt(denom) }));
  let leftover = abs - shares.reduce((a, b) => a + Number(b), 0);
  rema.sort((p, q) => (p.r === q.r ? p.i - q.i : p.r > q.r ? -1 : 1));
  const out = shares.map((s) => Number(s));
  for (let k = 0; k < rema.length && leftover > 0; k++, leftover--) out[rema[k]!.i]! += 1;
  return out.map((x) => sign * x);
}

export function formatMoney(minor: number, currency: Currency, locale = "en-US"): string {
  const exp = EXPONENT[currency];
  const neg = minor < 0;
  const abs = Math.abs(minor);
  const base = 10 ** exp;
  const major = Math.floor(abs / base);
  const frac = abs % base;
  // Format only the integer part with Intl, append the exact fractional digits ourselves.
  const nf = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: exp,
    maximumFractionDigits: exp,
  });
  const sample = nf.format(0);
  const intFmt = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(major);
  const symbol = sample.replace(/[\d.,\s ]/g, "");
  const fracStr = exp > 0 ? `.${String(frac).padStart(exp, "0")}` : "";
  return `${neg ? "-" : ""}${symbol}${intFmt}${fracStr}`;
}

/** Minor units as a plain major-unit number (cents to dollars, yen stay yen), for CSV and spreadsheets. */
export const toMajor = (minor: number, currency: Currency): number =>
  minor / 10 ** EXPONENT[currency];

/** Short money for headline figures: $395K, $1.2M. Exact values belong in tables, not tiles. */
export function formatMoneyCompact(minor: number, currency: Currency, locale = "en-US"): string {
  const major = minor / 10 ** EXPONENT[currency];
  if (Math.abs(major) < 10_000) return formatMoney(minor, currency, locale);
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    notation: "compact",
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  }).format(major);
}

export function formatBps(bps: number | null, digits = 1): string {
  if (bps === null) return "n/a";
  const sign = bps < 0 ? "-" : "";
  const abs = Math.abs(bps);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  const f = digits === 0 ? "" : `.${String(frac).padStart(2, "0").slice(0, digits)}`;
  return `${sign}${whole}${f}%`;
}

/** Parse a decimal string like "1,234.5" into minor units without floating point. */
export function parseMajor(input: string, currency: Currency): number | null {
  const exp = EXPONENT[currency];
  const m = /^(-)?(\d{1,15})(?:\.(\d+))?$/.exec(input.trim().replace(/,/g, ""));
  if (!m) return null;
  const frac = m[3] ?? "";
  if (frac.length > exp) return null;
  const minor = Number(m[2]) * 10 ** exp + (frac ? Number(frac.padEnd(exp, "0")) : 0);
  return m[1] ? -minor : minor;
}

/** Fixed, documented demo FX rates (bps of USD). Not live data. */
export const DEMO_FX_BPS: Record<Currency, number> = {
  USD: 10_000,
  EUR: 9_200,
  GBP: 7_900,
  JPY: 1_500_000,
};

/** Convert USD minor units to the target currency minor units using the fixed demo rate. */
export function fromUsdMinor(usdMinor: number, currency: Currency): number {
  if (currency === "USD") return usdMinor;
  // USD minor (2dp) -> target major = usd/100 * rate; target minor = that * 10^exp
  const num = DEMO_FX_BPS[currency] * 10 ** EXPONENT[currency];
  return mulDiv(usdMinor, num, BPS * 100);
}

/** Inverse of fromUsdMinor, so amounts in different currencies can be compared and sorted. */
export function toUsdMinor(minor: number, currency: Currency): number {
  if (currency === "USD") return minor;
  const den = DEMO_FX_BPS[currency] * 10 ** EXPONENT[currency];
  return mulDiv(minor, BPS * 100, den);
}
