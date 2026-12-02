import type { Currency } from "@/lib/money";

export type AmendmentMode = "terms" | "lines";
export type AmendmentStatus = "draft" | "active";

export type AmendmentOp =
  | {
      op: "add";
      productId: string;
      qty: number;
      termMonths: number;
      selection?: Record<string, string | string[]>;
      coTerm: boolean;
    }
  | { op: "remove"; assetId: string }
  | { op: "changeQty"; assetId: string; qty: number }
  | { op: "upgrade"; assetId: string; selection: Record<string, string | string[]> };

export interface DeltaLine {
  opIndex: number;
  kind: "added" | "removed" | "changed";
  assetId: string | null;
  productName: string;
  description: string;
  qtyBefore: number | null;
  qtyAfter: number | null;
  /** Prorated span the delta covers. Null for one-time items. */
  proration: { remainingDays: number; totalDays: number } | null;
  /** Signed price change in minor units. */
  deltaMinor: number;
  note: string;
}

export interface AmendmentDelta {
  currency: Currency;
  effectiveDate: string;
  /** Latest end date among the contract's recurring assets: where co-termed additions end. */
  coTermEnd: string | null;
  added: DeltaLine[];
  removed: DeltaLine[];
  changed: DeltaLine[];
  totalMinor: number;
}

export interface Amendment {
  id: string;
  number: string;
  mode: AmendmentMode;
  status: AmendmentStatus;
  parentContractId: string;
  /** The amendment's own contract (reviewed, redlined and signed like any contract). Null until created. */
  contractId: string | null;
  accountId: string;
  orderId: string;
  effectiveDate: string;
  /** Line-item mode only. */
  ops: AmendmentOp[];
  delta: AmendmentDelta | null;
  rev: number;
  createdAt: string;
  updatedAt: string;
  appliedAt: string | null;
}

export const MAX_OPS = 12;
