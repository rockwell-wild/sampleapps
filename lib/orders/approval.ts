import { APPROVAL_DISCOUNT_BPS } from "@/lib/pricing/types";
import type { Order, OrderLine } from "./types";

export type ApprovalAction = "requested" | "approved" | "rejected";

export interface ApprovalEntry {
  at: string;
  action: ApprovalAction;
  actor: string;
  comment?: string;
  /** What the order's discounted lines looked like when this was recorded. */
  fingerprint: string;
}

export type ApprovalState = "not_required" | "required" | "pending" | "approved" | "rejected";

export const MAX_APPROVAL_ENTRIES = 40;
export const APPROVAL_COMMENT_MAX = 300;

/** The deepest discount on the line: the line discount or any ramp period's extra discount. */
export const deepestDiscountBps = (l: OrderLine): number =>
  Math.max(l.adjust?.discountBps ?? 0, ...(l.adjust?.periodDiscountBps ?? []));

export const exceedsLimit = (l: OrderLine): boolean =>
  deepestDiscountBps(l) > APPROVAL_DISCOUNT_BPS;

/** Lines that need a decision: manual discount above the approval limit. */
export const approvalLines = (o: Order): OrderLine[] => o.lines.filter(exceedsLimit);

/**
 * Identifies exactly what an approval covers: each over-limit line, its discount and its net price.
 * Any change to those (or a new over-limit line) changes it, so an approval never silently
 * carries over to different numbers. Not a security hash.
 */
export function fingerprint(o: Order): string {
  const s = approvalLines(o)
    .map((l) => `${l.id}:${deepestDiscountBps(l)}:${l.pricing.netTotalMinor}`)
    .join("|");
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
}

export function approvalState(o: Order): ApprovalState {
  if (approvalLines(o).length === 0) return "not_required";
  const last = o.approvals?.[o.approvals.length - 1];
  if (!last || last.fingerprint !== fingerprint(o)) return "required";
  return last.action === "requested" ? "pending" : last.action;
}

export const canGenerateContract = (o: Order): boolean => {
  const s = approvalState(o);
  return s === "not_required" || s === "approved";
};

export const APPROVAL_LABEL: Record<ApprovalState, string> = {
  not_required: "Not required",
  required: "Approval required",
  pending: "Awaiting approval",
  approved: "Approved",
  rejected: "Rejected",
};
