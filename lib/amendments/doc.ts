import type { Account } from "@/lib/accounts/schema";
import { PROVIDER_NAME } from "@/lib/contracts/clauses";
import type { Contract } from "@/lib/contracts/types";
import { formatMoney } from "@/lib/money";
import type { PMJson } from "@/lib/editor/schema";
import { prorationText } from "./format";
import type { Amendment, AmendmentDelta, DeltaLine } from "./types";

type Json = PMJson;
const text = (t: string, marks?: Json[]): Json =>
  marks ? { type: "text", text: t, marks } : { type: "text", text: t };
const para = (t: string): Json => ({ type: "paragraph", content: t ? [text(t)] : [] });
const heading = (level: 1 | 2 | 3, t: string): Json => ({
  type: "heading",
  attrs: { level },
  content: [text(t)],
});
const cell = (type: "table_cell" | "table_header", lines: string[]): Json => ({
  type,
  content: (lines.length ? lines : [""]).map((l) =>
    type === "table_header"
      ? { type: "paragraph", content: [text(l, [{ type: "strong" }])] }
      : para(l),
  ),
});
const row = (cells: Json[]): Json => ({ type: "table_row", content: cells });

function section(title: string, lines: DeltaLine[], currency: AmendmentDelta["currency"]): Json[] {
  if (!lines.length) return [];
  const header = row(
    ["Item", "Change", "Qty before", "Qty after", "Prorated period", "Price change"].map((h) =>
      cell("table_header", [h]),
    ),
  );
  const body = lines.map((l) =>
    row([
      cell("table_cell", [l.productName]),
      cell("table_cell", [l.description]),
      cell("table_cell", [l.qtyBefore === null ? "None" : String(l.qtyBefore)]),
      cell("table_cell", [l.qtyAfter === null ? "None" : String(l.qtyAfter)]),
      cell("table_cell", [prorationText(l.proration)]),
      cell("table_cell", [formatMoney(l.deltaMinor, currency), l.note]),
    ]),
  );
  return [heading(3, title), { type: "table", content: [header, ...body] }];
}

/** Amendment document for a line-item amendment: the changes, the prorated pricing and the co-term. */
export function generateAmendmentDoc(args: {
  account: Account;
  parent: Contract;
  amendment: Amendment;
  delta: AmendmentDelta;
}): Json {
  const { account, parent, amendment, delta } = args;
  const { currency } = delta;
  const total = delta.totalMinor;
  const content: Json[] = [
    heading(1, `Amendment ${amendment.number}`),
    para(
      `This Amendment amends contract ${parent.number} (the Master Services Agreement and Order Form) between ${PROVIDER_NAME} and ${account.name}, effective ${delta.effectiveDate}.`,
    ),
    ...section("Items added", delta.added, currency),
    ...section("Items removed", delta.removed, currency),
    ...section("Items changed", delta.changed, currency),
    heading(3, "Pricing"),
    para(
      total >= 0
        ? `Net additional fees under this Amendment: ${formatMoney(total, currency)}, prorated for the remainder of the current term.`
        : `Net credit under this Amendment: ${formatMoney(-total, currency)}, prorated for the remainder of the current term.`,
    ),
  ];
  if (delta.coTermEnd && delta.added.some((l) => l.proration)) {
    content.push(
      para(
        `Co-term: items added by this Amendment end on ${delta.coTermEnd}, together with the existing subscriptions.`,
      ),
    );
  }
  content.push(
    para(
      "Except as amended here, the Master Services Agreement and Order Form remain unchanged. If this Amendment conflicts with them, this Amendment prevails.",
    ),
  );
  return { type: "doc", content };
}
