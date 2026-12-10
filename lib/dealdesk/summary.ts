import { formatMoney } from "@/lib/money";
import type { DealRequest } from "./request";
import type { StoredRequest } from "./store";

/**
 * The deal request in plain lines, written by code. This is all the tool-loop model ever learns about a
 * pasted email: it never sees the email itself, so instructions hidden in the email cannot reach it, and
 * every number here is one the customer wrote and the evidence check confirmed.
 */
export function summarizeRequest(
  rec: Pick<StoredRequest, "id" | "version"> & { source?: StoredRequest["source"] },
  r: DealRequest,
): string[] {
  const out: string[] = [
    rec.source === "agent"
      ? `Deal request ${rec.id} version ${rec.version}, sent already structured by a connected agent.`
      : `Deal request ${rec.id} version ${rec.version}, read from a pasted email (the email itself is not shown).`,
  ];
  const a = r.account;
  out.push(
    `Customer: ${a.name ?? "not stated"}${a.customerType ? ` (${a.customerType} customer)` : ""}${a.industry ? `, ${a.industry}` : ""}${a.currencyHint ? `, currency ${a.currencyHint}` : ""}.`,
  );
  if (!r.lines.length) out.push("Products: none stated.");
  r.lines.forEach((l, i) =>
    out.push(
      `Line ${i + 1}: "${l.productHint}", quantity ${l.qty ?? "not stated"}${l.unit ? ` ${l.unit}` : ""}, term ${l.termMonths ? `${l.termMonths} months` : "not stated"}${l.optionHints.length ? `, options: ${l.optionHints.join(", ")}` : ""}.`,
    ),
  );
  out.push(`Discount ask: ${discountText(r)}.`);
  if (r.startDate) out.push(`Requested start: ${r.startDate}.`);
  if (r.paymentTermsAsk) out.push(`Payment terms asked: Net ${r.paymentTermsAsk.days}.`);
  r.nonStandardAsks.forEach((n) => out.push(`Non-standard ask (${n.category}): ${n.text}.`));
  if (r.missing.length) out.push(`Not stated: ${r.missing.join("; ")}.`);
  return out;
}

export function discountText(r: DealRequest): string {
  const d = r.discountAsk;
  switch (d.kind) {
    case "none":
      return "none";
    case "percent":
      return `${d.percent}% off`;
    case "target_total":
      return `a total of ${formatMoney(d.targetTotal.amountMinor, d.targetTotal.currency)}`;
    case "per_unit":
      return `${formatMoney(d.perUnitAsk.amountMinor, d.perUnitAsk.currency)} per unit${d.productHint ? ` for ${d.productHint}` : ""}`;
  }
}
