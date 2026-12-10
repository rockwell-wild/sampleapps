import { PRODUCTS } from "@/lib/catalog";
import type { Product } from "@/lib/catalog/types";
import { evaluate } from "@/lib/rules/evaluate";
import type { Selection } from "@/lib/rules";
import type { DealLine } from "./request";

/**
 * Deterministic resolution of a customer's words to catalog products and options. No model is involved:
 * SKU first, then the product name, then a catalog alias, then words in the catalog's own text. When two
 * or more products are equally good matches the line comes back for clarification; nothing is guessed.
 * Options are matched to the configurator's labels, then the rules engine decides: a violation comes back
 * with the engine's own reason, the selection is never forced.
 */

const STOP = new Set([
  "a",
  "an",
  "the",
  "of",
  "for",
  "and",
  "with",
  "on",
  "to",
  "our",
  "we",
  "plan",
  "license",
  "licenses",
  "licence",
  "licences",
  "units",
  "unit",
]);

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/[\s-]+/)
    .filter((w) => w && !STOP.has(w))
    .map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w));

const norm = (s: string) => words(s).join(" ");
/** Whole-word containment on normalized text. */
const hasPhrase = (hay: string, needle: string) =>
  !!needle && ` ${norm(hay)} `.includes(` ${norm(needle)} `);

export interface Candidate {
  id: string;
  name: string;
  sku: string;
}
const cand = (p: Product): Candidate => ({ id: p.id, name: p.name, sku: p.sku });

export type ProductMatch =
  | { kind: "found"; product: Product; by: "sku" | "name" | "alias" | "search" }
  | { kind: "ambiguous"; candidates: Candidate[] }
  | { kind: "none" };

export function resolveProduct(hint: string, catalog: readonly Product[] = PRODUCTS): ProductMatch {
  const pick = (hits: Product[], by: "sku" | "name" | "alias" | "search"): ProductMatch | null =>
    hits.length === 1
      ? { kind: "found", product: hits[0]!, by }
      : hits.length > 1
        ? { kind: "ambiguous", candidates: hits.slice(0, 5).map(cand) }
        : null;

  const tokens = hint.toUpperCase().split(/[^A-Z0-9-]+/);
  const bySku = catalog.filter((p) => tokens.includes(p.sku.toUpperCase()));
  const sku = pick(bySku, "sku");
  if (sku) return sku;

  const byName = catalog.filter(
    (p) => hasPhrase(hint, p.name) || (norm(hint).length >= 4 && hasPhrase(p.name, hint)),
  );
  const name = pick(byName, "name");
  if (name) return name;

  // The longest alias wins, so "AI platform" beats a bare "tokens" that two products share.
  let best = 0;
  let byAlias: Product[] = [];
  for (const p of catalog)
    for (const a of p.aliases ?? []) {
      if (!hasPhrase(hint, a)) continue;
      const len = norm(a).length;
      if (len > best) {
        best = len;
        byAlias = [p];
      } else if (len === best && !byAlias.includes(p)) byAlias.push(p);
    }
  const alias = pick(byAlias, "alias");
  if (alias) return alias;

  // Words in the catalog's own text: the products matching the most words, if any matched at all.
  const ws = words(hint);
  if (!ws.length) return { kind: "none" };
  const scored = catalog
    .map((p) => {
      const hay = ` ${norm(`${p.name} ${p.sku} ${p.description} ${p.tags.join(" ")} ${p.unit}`)} `;
      return { p, score: ws.filter((w) => hay.includes(` ${w} `)).length };
    })
    .filter((x) => x.score > 0);
  if (!scored.length) return { kind: "none" };
  const top = Math.max(...scored.map((x) => x.score));
  return pick(
    scored.filter((x) => x.score === top).map((x) => x.p),
    "search",
  )!;
}

export interface OptionResult {
  selection: Selection;
  /** Hints that matched no option, or more than one. */
  unmatched: string[];
  /** Readable notes, such as which build a hint picked. */
  notes: string[];
}

/** Maps option hints onto a configurable product's attributes, starting from its default selection. */
export function resolveOptions(product: Product, hints: string[]): OptionResult {
  const cfg = product.config;
  const selection: Selection = { ...(product.defaultSelection ?? {}) };
  const unmatched: string[] = [];
  const notes: string[] = [];
  if (!cfg) return { selection, unmatched: [...hints], notes };
  for (const h of hints) {
    const preset = product.presets?.find((p) => norm(p.label) === norm(h));
    if (preset) {
      Object.assign(selection, preset.selection);
      notes.push(`Started from the ${preset.label} build.`);
      continue;
    }
    // Most specific match first: "Large" is the Large tier, not also "Extra large".
    const all = cfg.attributes.flatMap((a) => a.options.map((o) => ({ a, o })));
    const tiers = [
      ({ o }: (typeof all)[number]) => norm(o.label) === norm(h),
      ({ o }: (typeof all)[number]) =>
        norm(h).length >= 3 && norm(o.label).startsWith(`${norm(h)} `),
      ({ o }: (typeof all)[number]) =>
        hasPhrase(h, o.label) || (norm(h).length >= 4 && hasPhrase(o.label, h)),
    ];
    const hits = tiers.map((t) => all.filter(t)).find((xs) => xs.length > 0) ?? [];
    if (hits.length !== 1) {
      unmatched.push(h);
      continue;
    }
    const { a, o } = hits[0]!;
    if (a.type === "multi") {
      const cur = [selection[a.id] ?? []].flat().filter((v) => v !== "none");
      selection[a.id] = cur.includes(o.id) ? cur : [...cur, o.id];
    } else selection[a.id] = o.id;
  }
  return { selection, unmatched, notes };
}

export type LineResolution =
  | {
      status: "ready";
      index: number;
      hint: string;
      productId: string;
      productName: string;
      qty: number;
      termMonths: number;
      selection?: Selection;
      notes: string[];
    }
  | {
      status: "needs_clarification";
      index: number;
      hint: string;
      reason: string;
      candidates?: Candidate[];
    }
  | { status: "invalid"; index: number; hint: string; productName: string; reasons: string[] };

/** Everything code can decide about one requested line before any order exists. */
export function resolveLine(line: DealLine, index: number): LineResolution {
  const hint = line.productHint;
  const m = resolveProduct(hint);
  if (m.kind === "none")
    return {
      status: "needs_clarification",
      index,
      hint,
      reason: `No catalog product matches "${hint}".`,
    };
  if (m.kind === "ambiguous")
    return {
      status: "needs_clarification",
      index,
      hint,
      reason: `"${hint}" matches ${m.candidates.length} products; which one?`,
      candidates: m.candidates,
    };
  const p = m.product;
  if (line.qty === undefined)
    return {
      status: "needs_clarification",
      index,
      hint,
      reason: `The quantity of ${p.name} is not stated.`,
    };

  const reasons: string[] = [];
  const annual = p.billing === "annual";
  const terms = p.termOptions ?? [12, 24, 36];
  let termMonths = annual ? p.defaultTermMonths : 0;
  const notes: string[] = [];
  if (annual && line.termMonths !== undefined) {
    if (terms.includes(line.termMonths)) termMonths = line.termMonths;
    else
      reasons.push(
        `${p.name} is sold on ${terms.join(", ")} month terms, not ${line.termMonths}. Pick one of those.`,
      );
  } else if (annual) notes.push(`Term not stated; used the standard ${termMonths} months.`);
  if (line.qty < p.minQty || line.qty > p.maxQty)
    reasons.push(`${p.name} is sold in quantities of ${p.minQty} to ${p.maxQty}.`);

  let selection: Selection | undefined;
  if (p.config) {
    const o = resolveOptions(p, line.optionHints);
    selection = o.selection;
    notes.push(...o.notes);
    if (o.unmatched.length)
      notes.push(`Not matched to an option, so left out: ${o.unmatched.join(", ")}.`);
    // The rules engine has the last word, with its own reasons.
    const ev = evaluate(p.config, selection, line.qty);
    for (const v of ev.violations) reasons.push(v.message);
  } else if (line.optionHints.length)
    notes.push(`${p.name} has no options, so these were left out: ${line.optionHints.join(", ")}.`);

  if (reasons.length) return { status: "invalid", index, hint, productName: p.name, reasons };
  return {
    status: "ready",
    index,
    hint,
    productId: p.id,
    productName: p.name,
    qty: line.qty,
    termMonths,
    ...(selection ? { selection } : {}),
    notes,
  };
}

const SUFFIXES =
  /\b(inc|incorporated|llc|ltd|limited|gmbh|ag|kk|plc|co|corp|corporation|company|sa|sas|bv|nv|pty|oy|ab)\b/g;

/** How account names are compared: case, punctuation and legal suffixes do not matter. */
export const normalizeAccountName = (name: string) =>
  name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(SUFFIXES, " ")
    .replace(/\s+/g, " ")
    .trim();
