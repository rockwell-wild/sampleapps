import { PRODUCTS } from "@/lib/catalog";
import { createRng } from "@/lib/rng";
import type { LineInput } from "@/lib/api/endpoints/schemas";

/**
 * Deterministic, valid line inputs spread across the catalog (quantities, terms, ramp and uplift
 * products included). Pure, so the pricing sheet and the server seed produce the same rows.
 */
export function sampleLines(count: number, seed: string): LineInput[] {
  const rng = createRng(seed);
  const out: LineInput[] = [];
  for (let i = 0; i < count; i++) {
    const p = rng.pick(PRODUCTS);
    const span = Math.max(1, p.maxQty - p.minQty);
    // Skew toward small and mid quantities so volume tiers matter but totals stay sensible.
    // A configurable product's default options only allow certain quantities, so keep its default.
    const qty = p.config
      ? p.defaultQty
      : Math.min(
          p.maxQty,
          Math.max(p.minQty, p.minQty + Math.round(span * Math.pow(rng.next(), 2.2) * 0.4)),
        );
    let termMonths = 0;
    if (p.billing === "annual") {
      if (p.ramp) termMonths = p.ramp.years.length * 12;
      else termMonths = rng.pick(p.termOptions ?? [12, 24, 36]);
    }
    out.push({ productId: p.id, qty, termMonths });
  }
  return out;
}
