import type { StepKind, TraceStep } from "@/lib/pricing/types";

/**
 * What each kind of price step depends on, in plain words, so a waterfall bar says what moves it. Text
 * only: the amounts and the step's own reason come from the engine's trace, untouched.
 */
const DRIVER: Record<StepKind, string> = {
  list: "The starting point: quantity times the list unit price, times the term in years for annual products. Changes with quantity and term.",
  adder:
    "An option you picked. Priced per unit (moves with quantity) or as a flat fee. Change the option to remove it.",
  ramp: "The committed quantity steps up by contract year, so early years cost less. Set by the product's ramp schedule and the term.",
  uplift:
    "Renewal years cost more by the uplift rate, capped over year 1. Changes with the term; a 12 month term has no uplift.",
  volume:
    "A quantity break. The tier is set by the total quantity on this line and applies to every unit. Changes with quantity.",
  promo:
    "A promotion. Depends on today's date, the customer type (new or existing) and the minimum term.",
  discount:
    "A negotiated discount recorded on the order line. Above the approval threshold it needs approval before a contract.",
  net: "What is invoiced: list, plus options, minus every adjustment above.",
  rebate:
    "Paid back after the sale when annual spend meets the threshold. It does not change the invoice, only the effective net.",
};

export function explainStep(step: Pick<TraceStep, "kind">): string {
  return DRIVER[step.kind];
}

/** The note for the extra "Effective net" bar the waterfall adds after a rebate. */
export const EFFECTIVE_NET_NOTE =
  "Net after the rebate is paid back. What the deal is worth once the rebate is settled.";
