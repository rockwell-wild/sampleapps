import { EXPONENT, type Currency } from "@/lib/money";
import { ACCOUNT_CURRENCIES, INDUSTRIES } from "@/lib/accounts/schema";
import {
  MAX_QUOTE_CHARS,
  MAX_REQUEST_LINES,
  dealRequestSchema,
  normalizeWs,
  type DealLine,
  type DealRequest,
  type DiscountAsk,
  type DroppedField,
  type Wire,
} from "./request";

/**
 * Turns the extraction model's output into a `DealRequest` the rest of the system can trust: every field
 * must come with a quote of at most 80 characters that appears in the email (compared case-insensitively
 * after whitespace normalization), and every number must appear in its own quote. A field that fails is
 * dropped and reported, never repaired. So a model that invents a customer, a quantity or a price ends up
 * with an emptier request, not a wrong one.
 */

const MULT: Record<string, number> = {
  k: 1_000,
  thousand: 1_000,
  m: 1_000_000,
  mm: 1_000_000,
  mn: 1_000_000,
  million: 1_000_000,
};

/** Every number written in a quote: "1,200", "1 200", "90k", "1.5 million", "12.5%". */
export function numbersIn(quote: string): number[] {
  const out: number[] = [];
  const re = /(\d{1,3}(?:[, ]\d{3})+|\d+)(?:\.(\d+))?\s*(k|mm|mn|m|thousand|million)?(?![a-z])/gi;
  // \s also matches a non-breaking space, so "1 200" written either way reads as 1200.
  for (const m of quote.replace(/\s+/g, " ").matchAll(re)) {
    const whole = m[1]!.replace(/[, ]/g, "");
    const n = Number(`${whole}${m[2] ? `.${m[2]}` : ""}`);
    if (!Number.isFinite(n)) continue;
    out.push(n);
    const mult = m[3] ? MULT[m[3].toLowerCase()] : undefined;
    if (mult) out.push(Math.round(n * mult * 100) / 100);
  }
  return out;
}

const WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  twelve: 12,
  twenty: 20,
  fifty: 50,
  hundred: 100,
};

/** Is `n` written in the quote? Terms also match when the quote says years ("3-year" is 36 months). */
export function numberInQuote(n: number, quote: string, opts: { months?: boolean } = {}): boolean {
  const found = numbersIn(quote);
  for (const [w, v] of Object.entries(WORDS))
    if (new RegExp(`\\b${w}\\b`, "i").test(quote)) found.push(v);
  if (found.some((x) => Math.abs(x - n) < 1e-9)) return true;
  if (opts.months && /\b(years?|yrs?|annual|annually)\b|-year/i.test(quote))
    return (
      found.some((x) => Math.abs(x * 12 - n) < 1e-9) || (n === 12 && /annual|one-year/i.test(quote))
    );
  return false;
}

const CURRENCY_WORDS: Array<[RegExp, Currency]> = [
  [/\bUSD\b|US\$|\$|\bdollars?\b/i, "USD"],
  [/\bEUR\b|€|\beuros?\b/i, "EUR"],
  [/\bGBP\b|£|\bpounds?\b|\bsterling\b/i, "GBP"],
  [/\bJPY\b|¥|\byen\b/i, "JPY"],
];

/** A currency named by code or symbol, in a value or in its quote. */
export function currencyOf(...texts: Array<string | null | undefined>): Currency | undefined {
  for (const t of texts) {
    if (!t) continue;
    const code = t.trim().toUpperCase();
    if ((ACCOUNT_CURRENCIES as readonly string[]).includes(code)) return code as Currency;
    for (const [re, c] of CURRENCY_WORDS) if (re.test(t)) return c;
  }
  return undefined;
}

const industryOf = (v: string) =>
  INDUSTRIES.find((i) => normalizeWs(i) === normalizeWs(v)) ??
  INDUSTRIES.find((i) => normalizeWs(v).includes(normalizeWs(i)));

export interface Verified {
  request: DealRequest;
  dropped: DroppedField[];
}

/** Builds a verified request from the model's output and the email it was read from. */
export function verify(wire: Wire, email: string): Verified {
  const haystack = normalizeWs(email);
  const dropped: DroppedField[] = [];
  const evidence: Record<string, string> = {};

  /** True when the quote is usable for `field`; records the evidence, or the reason it was dropped. */
  const ok = (field: string, quote: string | null | undefined): quote is string => {
    const qt = quote?.trim() ?? "";
    const reason: DroppedField["reason"] | null = !qt
      ? "no_quote"
      : qt.length > MAX_QUOTE_CHARS
        ? "quote_too_long"
        : !haystack.includes(normalizeWs(qt))
          ? "quote_not_in_email"
          : null;
    if (reason) {
      dropped.push({ field, reason });
      return false;
    }
    evidence[field] = qt;
    return true;
  };
  const drop = (field: string, reason: DroppedField["reason"]) => {
    delete evidence[field];
    dropped.push({ field, reason });
  };
  const num = (field: string, f: { value: number; quote: string } | null, months = false) => {
    if (!f || !ok(field, f.quote)) return undefined;
    if (Number.isFinite(f.value) && numberInQuote(f.value, f.quote, { months })) return f.value;
    drop(field, "value_not_in_quote");
    return undefined;
  };
  const clip = (s: string, n: number) => s.trim().slice(0, n);

  // Account
  const a = wire.account;
  const account: DealRequest["account"] = {};
  if (a.name && ok("account.name", a.name.quote)) {
    if (normalizeWs(a.name.quote).includes(normalizeWs(a.name.value)) && a.name.value.trim())
      account.name = clip(a.name.value, 80);
    else drop("account.name", "value_not_in_quote");
  }
  if (a.industry && ok("account.industry", a.industry.quote)) {
    const ind = industryOf(a.industry.value);
    if (ind) account.industry = ind;
    else drop("account.industry", "invalid");
  }
  if (a.customerType && ok("account.customerType", a.customerType.quote))
    account.customerType = a.customerType.value;
  if (a.currency && ok("account.currencyHint", a.currency.quote)) {
    const c = currencyOf(a.currency.value, a.currency.quote);
    if (c) account.currencyHint = c;
    else drop("account.currencyHint", "invalid");
  }

  // Lines: a line without a verifiable product hint is dropped whole.
  const lines: DealLine[] = [];
  wire.lines.slice(0, MAX_REQUEST_LINES).forEach((l) => {
    const at = `lines.${lines.length}`;
    if (!l.product || !ok(`${at}.productHint`, l.product.quote)) return;
    const hint = clip(l.product.value, 60);
    if (!hint) {
      drop(`${at}.productHint`, "invalid");
      return;
    }
    const qty = num(`${at}.qty`, l.qty);
    const term = num(`${at}.termMonths`, l.termMonths, true);
    const line: DealLine = { productHint: hint, optionHints: [] };
    if (qty !== undefined) {
      if (Number.isInteger(qty) && qty >= 1 && qty <= 100_000) line.qty = qty;
      else drop(`${at}.qty`, "invalid");
    }
    if (term !== undefined) {
      if (Number.isInteger(term) && term >= 1 && term <= 120) line.termMonths = term;
      else drop(`${at}.termMonths`, "invalid");
    }
    if (l.unit?.trim()) line.unit = clip(l.unit, 30);
    for (const o of l.options.slice(0, 8))
      if (o.value.trim() && ok(`${at}.options.${line.optionHints.length}`, o.quote))
        line.optionHints.push(clip(o.value, 40));
    lines.push(line);
  });

  // Discount ask
  let discountAsk: DiscountAsk = { kind: "none" };
  const d = wire.discountAsk;
  if (d.kind !== "none" && ok("discountAsk", d.quote)) {
    const quote = d.quote!;
    if (d.kind === "percent") {
      if (
        d.percent !== null &&
        d.percent > 0 &&
        d.percent <= 100 &&
        numberInQuote(d.percent, quote)
      )
        discountAsk = { kind: "percent", percent: d.percent };
      else drop("discountAsk", "value_not_in_quote");
    } else {
      const c = currencyOf(d.currency, quote) ?? account.currencyHint;
      if (d.amount === null || !(d.amount > 0) || !numberInQuote(d.amount, quote) || !c)
        drop("discountAsk", d.amount !== null && c ? "value_not_in_quote" : "invalid");
      else {
        const amountMinor = Math.round(d.amount * 10 ** EXPONENT[c]);
        const money = { currency: c, amountMinor };
        discountAsk =
          d.kind === "target_total"
            ? { kind: "target_total", targetTotal: money }
            : {
                kind: "per_unit",
                perUnitAsk: money,
                ...(d.product?.trim() ? { productHint: clip(d.product, 60) } : {}),
              };
      }
    }
  }

  const out: DealRequest = {
    account,
    lines,
    discountAsk,
    nonStandardAsks: [],
    missing: [],
    evidence,
  };
  if (wire.startDate && ok("startDate", wire.startDate.quote)) {
    if (
      /^\d{4}-\d{2}-\d{2}$/.test(wire.startDate.value) &&
      !Number.isNaN(Date.parse(wire.startDate.value))
    )
      out.startDate = wire.startDate.value;
    else drop("startDate", "invalid");
  }
  const days = num("paymentTermsAsk", wire.paymentTermsDays);
  if (days !== undefined) {
    if (Number.isInteger(days) && days >= 0 && days <= 365) out.paymentTermsAsk = { days };
    else drop("paymentTermsAsk", "invalid");
  }
  for (const n of wire.nonStandardAsks.slice(0, 10)) {
    const field = `nonStandardAsks.${out.nonStandardAsks.length}`;
    if (n.text.trim() && ok(field, n.quote))
      out.nonStandardAsks.push({ category: n.category, text: clip(n.text, 120) });
  }

  // Missing facts: the model's list, plus what code can see is absent.
  const missing = new Set(wire.missing.map((m) => clip(m, 80)).filter(Boolean));
  if (!account.name) missing.add("Customer name");
  if (!lines.length) missing.add("Products");
  lines.forEach((l) => {
    if (l.qty === undefined) missing.add(clip(`Quantity for ${l.productHint}`, 80));
  });
  out.missing = [...missing].slice(0, 10);

  // The schema is the last word: anything it rejects is a bug in the checks above, so fail loudly.
  return { request: dealRequestSchema.parse(out), dropped };
}
