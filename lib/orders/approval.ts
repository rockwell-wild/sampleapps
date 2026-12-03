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

/** Two discounts applied one after the other (the period discount comes off the already discounted price). */
const stackBps = (a: number, b: number): number =>
  Math.round(10_000 - ((10_000 - a) * (10_000 - b)) / 10_000);

/**
 * The deepest effective discount on the line. A ramp's period discounts are taken after the line
 * discount, so a 15% line discount plus a 15% period discount is 27.75% in that period.
 */
export const deepestDiscountBps = (l: OrderLine): number => {
  const flat = l.adjust?.discountBps ?? 0;
  return Math.max(flat, ...(l.adjust?.periodDiscountBps ?? []).map((p) => stackBps(flat, p)));
};

/** Index of the ramp period with the deepest period discount, or -1 when no period discount applies. */
export const deepestPeriodIndex = (l: OrderLine): number => {
  const per = l.adjust?.periodDiscountBps ?? [];
  const max = Math.max(0, ...per);
  return max > 0 ? per.indexOf(max) : -1;
};

/** Short text for a line's discount: "10%", or "0 / 10 / 25%" by period for a ramp. */
export const discountSummary = (l: OrderLine): string => {
  const flat = l.adjust?.discountBps ?? 0;
  const per = l.adjust?.periodDiscountBps ?? [];
  const pct = (b: number) => `${b / 100}`;
  if (per.some((b) => b > 0)) {
    return `${flat ? `${pct(flat)}% + ` : ""}${per.map(pct).join(" / ")}%`;
  }
  return flat ? `${pct(flat)}%` : "";
};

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
