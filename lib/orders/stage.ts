import type { ContractStatus } from "@/lib/contracts/types";
import { approvalState } from "./approval";
import { isFinalized } from "./finalize";
import type { Order } from "./types";

/**
 * Where an order is on the way to a signed agreement. Derived, never stored, so it cannot drift
 * from the lines, approvals and contract it is computed from.
 */
export type OrderStage =
  | "proposal" // started, nothing configured yet
  | "pricing" // has lines in the cart, being priced and adjusted
  | "approval" // a discount needs a decision before a document can be made
  | "ready" // finalized: documents are made from it
  | "document" // a contract exists and is still a draft
  | "review" // contract out for review
  | "signing" // contract approved, ready to sign
  | "signed";

export const STAGE_LABEL: Record<OrderStage, string> = {
  proposal: "Proposal",
  pricing: "In the cart",
  approval: "Discount approval",
  ready: "Finalized",
  document: "Document ready",
  review: "In review",
  signing: "Ready to sign",
  signed: "Signed",
};

export function orderStage(order: Order, contractStatus?: ContractStatus | null): OrderStage {
  if (contractStatus) {
    if (contractStatus === "draft") return "document";
    if (contractStatus === "in_review") return "review";
    if (contractStatus === "approved") return "signing";
    return "signed";
  }
  if (order.contractId) return "signed";
  if (order.lines.length === 0) return "proposal";
  const a = approvalState(order);
  if (a !== "not_required" && a !== "approved") return "approval";
  return isFinalized(order) ? "ready" : "pricing";
}

/** The one thing to do next, in plain words. */
export function stageNext(stage: OrderStage): string {
  switch (stage) {
    case "proposal":
      return "Choose products to configure for this order.";
    case "pricing":
      return "Price and adjust the lines in the cart, then finalize the order.";
    case "ready":
      return "Finalized. Generate the proposal or contract.";
    case "approval":
      return "A discount is over the limit. Request approval before generating a document.";
    case "document":
      return "Review the draft contract.";
    case "review":
      return "Collect reviewer sign off.";
    case "signing":
      return "Send for signature.";
    case "signed":
      return "Signed. Amend it when terms change.";
  }
}
