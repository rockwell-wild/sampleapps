import { deepestDiscountBps } from "@/lib/orders/approval";
import type { Order } from "@/lib/orders/types";
import { formatMoney, toUsdMinor } from "@/lib/money";
import type { Contract } from "./types";

/** At or above this value (in USD) a contract always needs approval. */
export const APPROVAL_VALUE_USD_MINOR = 10_000_000; // $100,000
/** A line discounted this deeply or more needs approval, even though it is under the order's own 20% limit. */
export const APPROVAL_REVIEW_DISCOUNT_BPS = 1000;

export interface ContractApproval {
  required: boolean;
  /** Why, in plain language. Empty when approval is not required. */
  reasons: string[];
}

const netTotal = (o: Order) => o.lines.reduce((a, l) => a + l.pricing.netTotalMinor, 0);

/**
 * Whether a contract must go through review and approval before it can be signed. Standard deals skip the
 * step; anything large, deeply discounted or already escalated does not. Amendments are always reviewed.
 * The server enforces this on `draft` to `approved`, and the UI reads the same answer to choose the next step.
 */
export function contractApproval(contract: Pick<Contract, "kind">, order: Order): ContractApproval {
  if (contract.kind !== "master")
    return { required: true, reasons: ["Amendments are always reviewed before they are signed."] };
  const reasons: string[] = [];
  if (toUsdMinor(netTotal(order), order.currency) >= APPROVAL_VALUE_USD_MINOR)
    reasons.push(
      `The order is ${formatMoney(netTotal(order), order.currency)}, above the ${formatMoney(APPROVAL_VALUE_USD_MINOR, "USD")} threshold.`,
    );
  const deep = order.lines.filter((l) => deepestDiscountBps(l) >= APPROVAL_REVIEW_DISCOUNT_BPS);
  if (deep.length)
    reasons.push(
      `${deep.length === 1 ? "A line has" : `${deep.length} lines have`} a discount of ${APPROVAL_REVIEW_DISCOUNT_BPS / 100}% or more.`,
    );
  if ((order.approvals ?? []).some((a) => a.action === "approved"))
    reasons.push(
      "A discount above the order limit was approved, so the contract needs its own sign-off.",
    );
  return { required: reasons.length > 0, reasons };
}
