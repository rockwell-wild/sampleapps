import type { Account } from "@/lib/accounts/schema";
import { getProduct } from "@/lib/catalog";
import { formatMoney } from "@/lib/money";
import type { Order, OrderLine } from "@/lib/orders/types";
import type { PMJson } from "@/lib/editor/schema";
import { fillTemplate, GOVERNING_LAW_PLACEHOLDER, MSA_CLAUSES, PROVIDER_NAME } from "./clauses";
import { getTerm } from "./optional-terms";
import { formatTerm, summarizeSelection } from "./summary";
import { orderNet, totalsOf } from "@/lib/orders/totals";

type Json = PMJson;

const text = (t: string, marks?: Json[]): Json =>
  marks ? { type: "text", text: t, marks } : { type: "text", text: t };
const para = (t: string): Json => ({ type: "paragraph", content: t ? [text(t)] : [] });
const heading = (level: 1 | 2 | 3, t: string): Json => ({
  type: "heading",
  attrs: { level },
  content: [text(t)],
});
const strongPara = (t: string): Json => ({
  type: "paragraph",
  content: [text(t, [{ type: "strong" }])],
});

const cell = (type: "table_cell" | "table_header", lines: string[]): Json => ({
  type,
  content: (lines.length ? lines : [""]).map((l) =>
    type === "table_header" ? strongPara(l) : para(l),
  ),
});
const row = (cells: Json[]): Json => ({ type: "table_row", content: cells });
const table = (rows: Json[]): Json => ({ type: "table", content: rows });

export function resolveGoverningLaw(): string {
  return GOVERNING_LAW_PLACEHOLDER;
}

/** Longest term across lines. 0 when every line is one-time. */
export function longestTermMonths(lines: OrderLine[]): number {
  return lines.reduce((m, l) => Math.max(m, l.termMonths), 0);
}

function termLengthText(months: number): string {
  if (months <= 0) return "the period required to deliver the services in the Order Form";
  return formatTerm(months).replace(
    / \(\d+ months\)$/,
    months % 12 === 0 ? ` (${months} months)` : "",
  );
}

export interface TemplateInput {
  account: Account;
  order: Order;
  /** ISO date used as the effective date and for the price reference. */
  effectiveDate: string;
  /** Ids from the optional terms library, inserted before Governing Law in the order given. */
  terms?: string[];
}

/** The overage term for products sold as a usage commitment. Overage is a contract term, never priced. */
export const USAGE_OVERAGE_TERMS =
  "For products sold as a usage commitment, usage above the committed quantity is billed monthly in arrears at Provider's then-current list rate. Overage is not priced in any Order Form, and Order Form discounts do not apply to it.";
export const NO_USAGE_TERMS = "The fees in this Order Form are not based on usage.";

/** Whether any line is a usage commitment (see `Product.usageCommitted`). */
export const hasUsageCommitment = (lines: readonly OrderLine[]): boolean =>
  lines.some((l) => getProduct(l.productId)?.usageCommitted === true);

/** Variables available to the clause library, derived only from the account and order. */
export function contractVariables({
  account,
  order,
  effectiveDate,
}: TemplateInput): Record<string, string> {
  const net = orderNet(order);
  return {
    providerName: PROVIDER_NAME,
    customerName: account.name,
    customerAddress: `${account.address.line1}, ${account.address.city}, ${account.address.region} ${account.address.postalCode}, ${account.address.country}`,
    effectiveDate,
    paymentTerms: account.paymentTerms,
    currency: order.currency,
    termLength: termLengthText(longestTermMonths(order.lines)),
    governingLaw: resolveGoverningLaw(),
    liabilityCap: `Each party's total liability arising out of this Agreement is limited to the fees paid or payable under the applicable Order Form in the twelve (12) months before the claim (for the current Order Form, a total of ${formatMoney(net, order.currency)} in net fees).`,
    orderNumber: order.number,
    usageTerms: hasUsageCommitment(order.lines) ? USAGE_OVERAGE_TERMS : NO_USAGE_TERMS,
  };
}

function lineRows(order: OrderLine[], currency: Order["currency"]): Json[] {
  const header = row(
    ["#", "Product", "Configuration", "Qty", "Term", "Schedule", "Net price"].map((h) =>
      cell("table_header", [h]),
    ),
  );
  const body = order.map((l, i) => {
    const product = getProduct(l.productId);
    const config = product ? summarizeSelection(product, l.selection) : "Standard configuration";
    const schedule = l.pricing.schedule.length
      ? l.pricing.schedule.map(
          (r) =>
            `Year ${r.year}: ${r.qty} x ${formatMoney(r.unitListMinor, currency)}${r.capped ? " (cap applied)" : ""} = ${formatMoney(r.netMinor, currency)}`,
        )
      : ["No ramp"];
    const price = [formatMoney(l.pricing.netTotalMinor, currency)];
    if (l.pricing.rebateMinor > 0)
      price.push(
        `Effective after rebate: ${formatMoney(l.pricing.effectiveNetTotalMinor, currency)}`,
      );
    return row([
      cell("table_cell", [String(i + 1)]),
      cell("table_cell", [`${l.productName} (${l.sku})`]),
      cell("table_cell", [config]),
      cell("table_cell", [String(l.qty)]),
      cell("table_cell", [formatTerm(l.termMonths)]),
      cell("table_cell", schedule),
      cell("table_cell", price),
    ]);
  });
  return [header, ...body];
}

/**
 * Builds the contract document: a Master Services Agreement followed by an Order Form.
 * Returns ProseMirror JSON valid against lib/editor/schema.
 */
export function generateContractDoc(input: TemplateInput): Json {
  const { account, order, effectiveDate } = input;
  const vars = contractVariables(input);
  const f = (s: string) => fillTemplate(s, vars);

  const content: Json[] = [
    heading(1, "Master Services Agreement"),
    para(
      f(
        'This Master Services Agreement (the "Agreement") is made as of {{effectiveDate}} between {{providerName}} and {{customerName}}, of {{customerAddress}}.',
      ),
    ),
  ];
  const chosen = [...new Set(input.terms ?? [])].flatMap((id) => {
    const t = getTerm(id);
    return t ? [t] : [];
  });
  const at = MSA_CLAUSES.findIndex((c) => c.id === "governing-law");
  const clauses = [...MSA_CLAUSES.slice(0, at), ...chosen, ...MSA_CLAUSES.slice(at)];
  clauses.forEach((clause, i) => {
    content.push(heading(2, `${i + 1}. ${clause.title}`));
    for (const p of clause.body) content.push(para(f(p)));
  });

  content.push(heading(1, `Order Form ${order.number}`));
  content.push(
    para(
      f(
        "This Order Form is issued under the Master Services Agreement between {{providerName}} and {{customerName}} and is effective {{effectiveDate}}.",
      ),
    ),
  );

  content.push(heading(3, "Customer"));
  content.push(
    table(
      [
        ["Customer", account.name],
        ["Industry", account.industry],
        ["Address", vars.customerAddress!],
        [
          "Billing contact",
          `${account.billingContact.name}, ${account.billingContact.email}, ${account.billingContact.phone}`,
        ],
        ["Payment terms", account.paymentTerms],
        ["Currency", order.currency],
      ].map(([k, v]) => row([cell("table_header", [k!]), cell("table_cell", [v!])])),
    ),
  );

  content.push(heading(3, "Items"));
  content.push(table(lineRows(order.lines, order.currency)));

  const { net, rebate } = totalsOf(order.lines);
  content.push(para(`Total net fees: ${formatMoney(net, order.currency)}.`));
  if (rebate > 0)
    content.push(
      para(
        `Rebates payable after the sale: ${formatMoney(rebate, order.currency)}, for an effective total of ${formatMoney(net - rebate, order.currency)}.`,
      ),
    );
  content.push(para(`Prices are as of ${effectiveDate} and are quoted in ${order.currency}.`));

  return { type: "doc", content };
}
