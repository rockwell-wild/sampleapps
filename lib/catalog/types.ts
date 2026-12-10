import type { ConfigModel, Selection } from "@/lib/rules";

export type Category = "Software" | "Services" | "Hardware" | "Support";
export const CATEGORIES: Category[] = ["Software", "Services", "Hardware", "Support"];
export type ProductKind = "standalone" | "configurable" | "parametric" | "ramp" | "uplift";
export type CustomerType = "new" | "existing";

export interface VolumeTier {
  /** Applies when committed qty >= minQty. All units get the tier discount. */
  minQty: number;
  discountBps: number;
}

export interface Promotion {
  id: string;
  label: string;
  discountBps: number;
  /** Inclusive ISO dates (YYYY-MM-DD). */
  startDate: string;
  endDate: string;
  eligibility?: { minQty?: number; minTermMonths?: number; customerTypes?: CustomerType[] };
}

export interface Rebate {
  id: string;
  label: string;
  /** Earned when the line's net total (before rebate) is >= threshold. Inclusive. */
  thresholdMinor: number;
  rateBps: number;
}

export interface Ramp {
  dimension: "quantity" | "price";
  /** One entry per contract year, as bps of the committed qty (or of the unit price). */
  years: { year: number; bps: number }[];
}

export interface Uplift {
  /** Increase applied at each renewal year. */
  annualBps: number;
  /** Cumulative cap over year-1 price. */
  capBps: number;
}

export interface Sample {
  id: string;
  label: string;
  description: string;
  input: { qty: number; termMonths: number; selection?: Selection; customerType?: CustomerType };
}

export interface Product {
  id: string;
  sku: string;
  name: string;
  category: Category;
  kind: ProductKind;
  description: string;
  tags: string[];
  /**
   * Other names a buyer may use for this product ("copilot", "LLM"). Read only by catalog search
   * (`searchProducts`); they never affect pricing or rules.
   */
  aliases?: string[];
  /**
   * The quantity is a usage commitment. Usage above it is a contract term (the `usageTerms` clause
   * variable), billed at the then-current list rate; the pricing engine never prices overage.
   */
  usageCommitted?: boolean;
  unit: string;
  billing: "annual" | "one_time";
  /** USD minor units. Per unit per year (annual) or per unit (one_time). */
  listUnitMinor: number;
  costUnitMinor: number;
  minQty: number;
  maxQty: number;
  defaultQty: number;
  defaultTermMonths: number;
  /** Allowed terms in months. Omit for one_time (no term). */
  termOptions?: number[];
  volumeTiers?: VolumeTier[];
  promotions?: Promotion[];
  rebate?: Rebate;
  ramp?: Ramp;
  uplift?: Uplift;
  config?: ConfigModel;
  defaultSelection?: Selection;
  /** Pre-built configurations a visitor can start from and then change. */
  presets?: Array<{ id: string; label: string; description: string; selection: Selection }>;
  /** The product the demo leads with. Listed first and badged in the catalog. */
  flagship?: boolean;
  /** Name of the procedural 3D viewer. */
  viewer?: "desk";
  /** Products to recommend alongside this one, at the same quantity. */
  pairsWith?: Array<{
    productId: string;
    reason: string;
    /** Selection to start from, given this product's selection. */
    matchSelection?: "frame-color";
  }>;
  /** Discount on the paired products when they are added together with this one. */
  bundleDiscountBps?: number;
  samples?: Sample[];
}
