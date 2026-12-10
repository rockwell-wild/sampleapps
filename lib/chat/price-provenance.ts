import { PRODUCTS } from "@/lib/catalog/products";
import {
  APPROVAL_REVIEW_DISCOUNT_BPS,
  APPROVAL_VALUE_USD_MINOR,
} from "@/lib/contracts/approval-rule";
import {
  APPROVAL_DISCOUNT_BPS,
  MAX_MANUAL_DISCOUNT_BPS,
  MAX_UPLIFT_BPS,
  RAMP_FLOOR_BPS,
} from "@/lib/pricing/types";

/**
 * Price provenance: the assistant may only state a currency amount or a percentage that something other
 * than the model produced. Verified values come from this turn's tool results, the tool results and
 * visitor messages already in the conversation, the catalog, and the policy constants. Any other amount
 * or percentage in the answer is replaced with NOT_VERIFIED before the visitor sees it, and the server
 * stores the answer as shown. Quantities, dates, ids and other plain numbers are left alone: only a
 * number with a currency mark (symbol or code) or a percent sign is checked.
 *
 * The filter runs on the text stream and holds back only the end of a number that may still be growing
 * ("$1,2" before "34.50"), never the whole answer.
 */

export const NOT_VERIFIED = "[amount not verified]";

export interface Pools {
  money: number[];
  percent: number[];
}

interface Token {
  start: number;
  end: number;
  kind: "money" | "percent";
  value: number;
  /** Rounding the written form allows: "$10.4k" stands for anything from 10,350 to 10,450. */
  tol: number;
}

const NUM = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;
const SCALE = String.raw`(?:\s?(k|m|mn|bn|thousand|million|billion)\b)?`;
const SYM = String.raw`US\$|[$€£¥]`;
const CODE = String.raw`USD|EUR|GBP|JPY`;
const PATTERNS: Array<{ re: RegExp; kind: Token["kind"] }> = [
  { re: new RegExp(`(?:${SYM})\\s?(${NUM})${SCALE}`, "gi"), kind: "money" },
  { re: new RegExp(`\\b(?:${CODE})\\s?(${NUM})${SCALE}`, "g"), kind: "money" },
  { re: new RegExp(`(?<![\\d.,])(${NUM})${SCALE}\\s?(?:${CODE})\\b`, "g"), kind: "money" },
  { re: new RegExp(`(?<![\\d.,$€£¥])(${NUM})\\s?(?:%|percent\\b)`, "gi"), kind: "percent" },
];
const MULT: Record<string, number> = {
  k: 1e3,
  thousand: 1e3,
  m: 1e6,
  mn: 1e6,
  million: 1e6,
  bn: 1e9,
  billion: 1e9,
};

function parse(num: string, scale: string | undefined) {
  const clean = num.replace(/,/g, "");
  const decimals = clean.includes(".") ? clean.split(".")[1]!.length : 0;
  const mult = scale ? (MULT[scale.toLowerCase()] ?? 1) : 1;
  return { value: Number(clean) * mult, tol: 0.5 * 10 ** -decimals * mult };
}

/** Every currency amount and percentage in the text, without overlaps. */
export function amountTokens(text: string): Token[] {
  const all: Token[] = [];
  for (const { re, kind } of PATTERNS) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      const { value, tol } = parse(m[1]!, m[2]);
      all.push({ start: m.index!, end: m.index! + m[0].length, kind, value, tol });
    }
  }
  all.sort((a, b) => a.start - b.start || b.end - a.end);
  const out: Token[] = [];
  for (const t of all) if (!out.length || t.start >= out[out.length - 1]!.end) out.push(t);
  return out;
}

const BARE = new RegExp(NUM, "g");

/** Adds what a source vouches for: typed tokens, bare numbers in text, and numeric fields by key. */
export function addSource(pools: Pools, src: unknown, key = "", depth = 0): void {
  if (depth > 12 || src === null || src === undefined) return;
  if (typeof src === "string") {
    for (const t of amountTokens(src)) pools[t.kind].push(t.value);
    for (const m of src.matchAll(BARE)) {
      const n = Number(m[0].replace(/,/g, ""));
      pools.money.push(n);
      pools.percent.push(n);
    }
    return;
  }
  if (typeof src === "number") {
    if (!Number.isFinite(src)) return;
    const n = Math.abs(src);
    if (/bps$/i.test(key)) pools.percent.push(n / 100);
    else if (/minor$/i.test(key))
      pools.money.push(n / 100, n); // JPY has no minor units
    else if (/percent|pct/i.test(key)) pools.percent.push(n);
    else {
      pools.money.push(n);
      pools.percent.push(n);
    }
    return;
  }
  if (Array.isArray(src)) {
    for (const v of src) addSource(pools, v, key, depth + 1);
    return;
  }
  if (typeof src === "object")
    for (const [k, v] of Object.entries(src as Record<string, unknown>))
      addSource(pools, v, k, depth + 1);
}

let baseline: Pools | null = null;
/** The catalog's prices and the policy constants: true in every conversation. */
export function baselinePools(): Pools {
  if (baseline) return baseline;
  const p: Pools = { money: [], percent: [] };
  for (const bps of [
    APPROVAL_DISCOUNT_BPS,
    APPROVAL_REVIEW_DISCOUNT_BPS,
    MAX_MANUAL_DISCOUNT_BPS,
    MAX_UPLIFT_BPS,
    RAMP_FLOOR_BPS,
  ])
    p.percent.push(bps / 100);
  p.money.push(APPROVAL_VALUE_USD_MINOR / 100);
  // Internal unit costs are not prices: leave them out of what the catalog vouches for.
  const catalog = JSON.parse(
    JSON.stringify(PRODUCTS, (k, v) => (/^cost/i.test(k) ? undefined : v)),
  );
  addSource(p, catalog);
  baseline = p;
  return p;
}

const verified = (pools: Pools, t: Token) =>
  pools[t.kind].some((v) => Math.abs(v - t.value) <= t.tol + 1e-9);

/** Replaces each unverified amount or percentage; reports how many. */
export function redactUnverified(text: string, pools: Pools): { text: string; redacted: number } {
  const base = baselinePools();
  let out = "";
  let at = 0;
  let redacted = 0;
  for (const t of amountTokens(text)) {
    if (verified(pools, t) || verified(base, t)) continue;
    out += text.slice(at, t.start) + NOT_VERIFIED;
    at = t.end;
    redacted += 1;
  }
  return { text: out + text.slice(at), redacted };
}

/**
 * The end of the text that may still be part of an amount: a currency mark, a number with an optional
 * mark before it, and an optional word or sign after it ("percent", "EUR", "million", "%"). Held until
 * the next delta shows where it ends.
 */
const TAIL = new RegExp(
  String.raw`(?:(?:${SYM}|\b(?:${CODE}))\s?)?\d[\d,.]*(?:[^\S\n]?[A-Za-z%]{0,9})?$|(?:${SYM}|\b(?:USD?|U|EUR?|E|GBP?|GB?|JPY?|JP|J))\s?$`,
);

export function holdPoint(buf: string): number {
  const m = TAIL.exec(buf);
  return m ? m.index : buf.length;
}

/**
 * The stream filter. `seed` is what the conversation already vouches for (earlier tool results and
 * visitor messages); tool results in this turn are added as they stream past, before any text after
 * them. `onRedact` hears the count, never the text.
 */
export function priceProvenanceStream<C extends { type: string }>(
  seed: Pools,
  onRedact: (count: number) => void,
): TransformStream<C, C> {
  const pools: Pools = { money: [...seed.money], percent: [...seed.percent] };
  const held = new Map<string, string>();
  const emit = (controller: TransformStreamDefaultController<C>, id: string, text: string) => {
    if (!text) return;
    const r = redactUnverified(text, pools);
    if (r.redacted) onRedact(r.redacted);
    controller.enqueue({ type: "text-delta", id, delta: r.text } as unknown as C);
  };
  const flushAll = (controller: TransformStreamDefaultController<C>) => {
    for (const [id, buf] of held) emit(controller, id, buf);
    held.clear();
  };
  return new TransformStream<C, C>({
    transform(chunk, controller) {
      const c = chunk as C & { id?: string; delta?: unknown; output?: unknown };
      if (c.type === "tool-output-available") {
        addSource(pools, c.output);
        controller.enqueue(chunk);
        return;
      }
      if (c.type === "text-delta" && typeof c.delta === "string" && c.id !== undefined) {
        const buf = (held.get(c.id) ?? "") + c.delta;
        const cut = holdPoint(buf);
        held.set(c.id, buf.slice(cut));
        emit(controller, c.id, buf.slice(0, cut));
        return;
      }
      if (c.type === "text-end" && c.id !== undefined) {
        const buf = held.get(c.id);
        held.delete(c.id);
        if (buf) emit(controller, c.id, buf);
        controller.enqueue(chunk);
        return;
      }
      // Anything else ends the text in progress first, so the order of parts is kept.
      if (held.size) flushAll(controller);
      controller.enqueue(chunk);
    },
    flush(controller) {
      flushAll(controller);
    },
  });
}

/** What the replayed conversation vouches for: earlier tool outputs and the visitor's own messages. */
export function seedPools(
  messages: Array<{
    role: string;
    parts: Array<{ type: string; text?: string; output?: unknown }>;
  }>,
): Pools {
  const p: Pools = { money: [], percent: [] };
  for (const m of messages)
    for (const part of m.parts) {
      if (m.role === "user" && part.type === "text") addSource(p, part.text);
      if (part.type.startsWith("tool-") && part.output !== undefined) addSource(p, part.output);
    }
  return p;
}
