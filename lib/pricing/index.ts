import { getProduct, localizeProduct } from "@/lib/catalog";
import type { Currency } from "@/lib/money";
import { priceLine } from "./engine";
import type { PriceInput, PriceResult } from "./types";

export * from "./types";
export { priceLine };

/** Convenience: look up a catalog product, localize it, and price it. */
export function priceProductById(
  productId: string,
  currency: Currency,
  input: PriceInput,
): PriceResult | null {
  const p = getProduct(productId);
  if (!p) return null;
  return priceLine(localizeProduct(p, currency), currency, input);
}
