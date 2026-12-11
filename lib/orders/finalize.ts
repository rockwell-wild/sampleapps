import type { Order } from "./types";

/**
 * Finalizing: the visitor prices and adjusts lines in the order's cart, then finalizes, and documents are
 * made from the finalized order. Finalized is derived, never a flag to keep in step: the order stores a
 * key of its lines as they were when finalized, and it is finalized only while its lines still match.
 * Any change to a line's product, quantity, term, options, adjustments or price reopens the cart; putting
 * lines in a different order or group does not. Not a security hash.
 */
export function linesKey(lines: Order["lines"]): string {
  const s = lines
    .map((l) =>
      JSON.stringify([
        l.id,
        l.productId,
        l.qty,
        l.termMonths,
        l.selection ?? null,
        l.adjust ?? null,
        l.pricing.netTotalMinor,
      ]),
    )
    .sort()
    .join("|");
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return `${lines.length}:${h.toString(16).padStart(8, "0")}`;
}

export const isFinalized = (o: Pick<Order, "lines" | "finalized">): boolean =>
  o.lines.length > 0 && !!o.finalized && o.finalized.key === linesKey(o.lines);
