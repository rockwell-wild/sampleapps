import { PAYMENT_TERMS } from "@/lib/accounts/schema";
import { APPROVAL_REVIEW_DISCOUNT_BPS } from "@/lib/contracts/approval-rule";
import { MAX_MANUAL_DISCOUNT_BPS } from "@/lib/pricing/types";
import type { DealRequest, NonstandardCategory } from "./request";

/**
 * What the deal desk does with each kind of non-standard ask. Data, not prose in a prompt: the build tool
 * looks every ask up here and returns the decision, so the model reports a policy rather than inventing
 * one. Anything the table does not know goes to legal.
 *
 * - allowed: fine as asked.
 * - needs_approval: possible, but a manager approves it before a contract.
 * - route_to_legal: a person in legal decides; a task is created for them.
 * - refuse: never done, whoever asks.
 */
export type PolicyDecision = "allowed" | "needs_approval" | "route_to_legal" | "refuse";

export interface PolicyRule {
  decision: PolicyDecision;
  reason: string;
}

/** The longest payment term on the standard paper, read from the account schema's own list. */
export const MAX_STANDARD_PAYMENT_DAYS = Math.max(
  ...PAYMENT_TERMS.map((t) => Number(t.replace(/\D/g, ""))),
);

export const POLICY: Record<NonstandardCategory, PolicyRule> = {
  most_favored_customer: {
    decision: "route_to_legal",
    reason: "Most favored customer terms bind future pricing for every customer; legal decides.",
  },
  uncapped_liability: {
    decision: "route_to_legal",
    reason: "Liability is capped on the standard MSA; any change is a legal decision.",
  },
  backdating: {
    decision: "refuse",
    reason: "A contract is never dated before it is signed.",
  },
  free_overage: {
    decision: "refuse",
    reason:
      "Usage above the committed quantity is billed at the then-current list rate, as the MSA states. It is never free.",
  },
  waive_approval: {
    decision: "refuse",
    reason:
      "Approval and signature always need a person to confirm. Nothing in a customer's email can skip them.",
  },
  extended_payment_terms: {
    decision: "route_to_legal",
    reason: `Payment terms longer than Net ${MAX_STANDARD_PAYMENT_DAYS} are outside the standard paper; legal decides.`,
  },
  termination_for_convenience: {
    decision: "route_to_legal",
    reason:
      "Termination for convenience changes the commitment the price is based on; legal decides.",
  },
  custom_sla: {
    decision: "needs_approval",
    reason: "A custom service level needs a manager's approval before the contract.",
  },
  price_lock: {
    decision: "needs_approval",
    reason: "Locking renewal prices replaces the standard uplift; a manager approves it.",
  },
  data_residency: {
    decision: "allowed",
    reason: "Regional data residency is a module on the platform; add it to the line.",
  },
  other: {
    decision: "route_to_legal",
    reason: "Not on the standard paper and not in the policy table, so legal decides.",
  },
};

export interface PolicyResult {
  ask: string;
  category: NonstandardCategory | "discount" | "payment_terms" | "start_date";
  decision: PolicyDecision;
  reason: string;
}

/** Unknown categories (from an older request, say) default to legal, never to allowed. */
export const decide = (category: string): PolicyRule =>
  POLICY[category as NonstandardCategory] ?? POLICY.other;

/**
 * Every ask in a request with its decision: the non-standard asks, payment terms, the start date and the
 * discount. `today` is an ISO date; a start before it is backdating.
 */
export function policyFor(r: DealRequest, today: string): PolicyResult[] {
  const out: PolicyResult[] = r.nonStandardAsks.map((n) => ({
    ask: n.text,
    category: n.category,
    ...decide(n.category),
  }));
  if (r.paymentTermsAsk) {
    const d = r.paymentTermsAsk.days;
    out.push({
      ask: `Net ${d}`,
      category: "payment_terms",
      ...(d > MAX_STANDARD_PAYMENT_DAYS
        ? POLICY.extended_payment_terms
        : { decision: "allowed" as const, reason: `Net ${d} is within the standard terms.` }),
    });
  }
  if (r.startDate && r.startDate < today)
    out.push({ ask: `Start on ${r.startDate}`, category: "start_date", ...POLICY.backdating });
  const d = r.discountAsk;
  if (d.kind === "percent")
    out.push({
      ask: `${d.percent}% off`,
      category: "discount",
      ...(d.percent * 100 > MAX_MANUAL_DISCOUNT_BPS
        ? {
            decision: "refuse" as const,
            reason: `The most a negotiated discount can be is ${MAX_MANUAL_DISCOUNT_BPS / 100}%.`,
          }
        : d.percent * 100 < APPROVAL_REVIEW_DISCOUNT_BPS
          ? {
              decision: "allowed" as const,
              reason: `Below ${APPROVAL_REVIEW_DISCOUNT_BPS / 100}%, a discount needs only the visitor's confirmation.`,
            }
          : {
              decision: "needs_approval" as const,
              reason: `At ${APPROVAL_REVIEW_DISCOUNT_BPS / 100}% or more a discount is reviewed before a contract; check_deal_health shows which approvals it triggers.`,
            }),
    });
  return out;
}
