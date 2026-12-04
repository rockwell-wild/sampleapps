import { getProduct } from "@/lib/catalog";
import type { Asset } from "@/lib/assets/types";
import type { LineInput } from "@/lib/api/endpoints/schemas";
import type { PriceAdjust } from "@/lib/pricing/types";

export interface RenewalLine {
  input: LineInput;
  /** Only set on uplift products when the seller chose a yearly uplift. */
  adjust?: PriceAdjust;
  assetId: string;
}

/**
 * The lines of a renewal quote: every active, term based asset of the contract at its current
 * quantity and configuration (so amendments carry over), for the same term. One-time assets are not
 * renewed. A chosen yearly uplift applies only to products that have one; the engine still applies
 * the catalog's cumulative cap and records when it limited the increase.
 */
export function renewalLines(assets: Asset[], upliftAnnualBps?: number): RenewalLine[] {
  return assets
    .filter((a) => a.status === "active" && a.termMonths > 0)
    .map((a) => {
      const product = getProduct(a.productId);
      return {
        assetId: a.id,
        input: {
          productId: a.productId,
          qty: a.qty,
          termMonths: a.termMonths,
          ...(a.config ? { selection: a.config } : {}),
          customerType: a.customerType,
        },
        ...(upliftAnnualBps !== undefined && product?.uplift
          ? { adjust: { upliftAnnualBps } }
          : {}),
      };
    });
}
