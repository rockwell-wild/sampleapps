import type { CustomerType } from "@/lib/catalog/types";
import type { Currency } from "@/lib/money";
import type { PricedLine } from "@/lib/pricing/types";

export interface AssetRevision {
  at: string;
  amendmentId: string;
  description: string;
  qtyBefore: number;
  qtyAfter: number;
  netBeforeMinor: number;
  netAfterMinor: number;
}

/** What has been sold: one asset per signed order line (and per added line on an amendment). */
export interface Asset {
  id: string;
  number: string;
  accountId: string;
  orderId: string;
  contractId: string;
  lineId: string;
  productId: string;
  productName: string;
  sku: string;
  /** Normalized configuration snapshot (configurable products) or null. */
  config: Record<string, string[]> | null;
  configSummary: string;
  qty: number;
  /** 0 for one-time products. */
  termMonths: number;
  termStart: string;
  /** Null for one-time products (no term). */
  termEnd: string | null;
  currency: Currency;
  /** Full-term net price at the current qty and configuration, for this asset's own term. */
  netPriceMinor: number;
  /**
   * Co-termed assets: `pricing` is a 12-month price, and covers this many days (365). `netPriceMinor`
   * is that price scaled to the asset's own, shorter term, which is what was charged.
   */
  netBasisDays?: number;
  customerType: CustomerType;
  status: "active" | "removed";
  origin: { type: "order" | "amendment"; id: string };
  /** Price trace at signing or last amendment. */
  pricing: PricedLine;
  revisions: AssetRevision[];
  createdAt: string;
  updatedAt: string;
}
