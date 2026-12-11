import type { CustomerType } from "@/lib/catalog/types";
import type { Currency } from "@/lib/money";
import type { FieldChange } from "@/lib/history";
import type { ApprovalEntry } from "./approval";
import type { PriceAdjust, PricedLine } from "@/lib/pricing/types";

export interface OrderLine {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  qty: number;
  termMonths: number;
  /** Normalized selection (includes auto-included options). */
  selection?: Record<string, string[]>;
  customerType: CustomerType;
  /** The full priced result at the time the line was added (explainable trace included). */
  pricing: PricedLine;
  /** Deal-desk changes applied to this line, if any. */
  adjust?: PriceAdjust;
  /** A name the visitor (or the bundle) gave to a set of lines. Lines with the same name sit together. */
  group?: string;
  asOf: string;
  addedAt: string;
}

export interface Order {
  /** Who owns it (a demo user id). Absent on records made before owners existed. */
  ownerId?: string;
  id: string;
  number: string;
  accountId: string;
  currency: Currency;
  status: "draft" | "active";
  /** Set when the order's contract is signed. */
  contractId?: string | null;
  /** Set on a renewal quote: the signed contract it renews. */
  renewsContractId?: string;
  /**
   * Renewal orders: the day the new term starts, which is the day the renewed term ends (term ends
   * are exclusive), or today when it has already ended. The renewal contract takes effect on it.
   */
  startsOn?: string;
  lines: OrderLine[];
  /** Discount approval history, oldest first. */
  approvals?: ApprovalEntry[];
  /** When the cart was finalized, with a key of the lines then (see lib/orders/finalize.ts). */
  finalized?: { at: string; by: string; key: string } | null;
  /** Field level change history, oldest first. */
  history?: FieldChange[];
  rev: number;
  createdAt: string;
  updatedAt: string;
}

export const MAX_LINES_PER_ORDER = 300;
