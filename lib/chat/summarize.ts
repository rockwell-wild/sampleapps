import "server-only";
import type { Account } from "@/lib/accounts/schema";
import type { Amendment } from "@/lib/amendments/types";
import type { Asset } from "@/lib/assets/types";
import { STATUS_LABEL } from "@/lib/contracts/state";
import type { Contract } from "@/lib/contracts/types";
import { formatMoney } from "@/lib/money";
import type { Order } from "@/lib/orders/types";
import type { PricedLine } from "@/lib/pricing/types";
import { CHAT } from "./config";
import type { ChatCard } from "./types";

/** Compact views of records for the model and the chat cards. Documents and traces never go to the model. */

const clip = (s: string, n = 300) => (s.length > n ? `${s.slice(0, n)}…` : s);
const orderNet = (o: Order) => o.lines.reduce((a, l) => a + l.pricing.netTotalMinor, 0);

export const accountView = (a: Account) => ({
  id: a.id,
  name: clip(a.name, 80),
  industry: a.industry,
  currency: a.currency,
  paymentTerms: a.paymentTerms,
  customerType: a.customerType,
  billingContact: clip(a.billingContact.name, 80),
  city: clip(a.address.city, 60),
  country: a.address.country,
});

export const orderView = (o: Order) => ({
  id: o.id,
  number: o.number,
  status: o.status,
  accountId: o.accountId,
  currency: o.currency,
  lines: o.lines.map((l) => ({
    lineId: l.id,
    product: l.productName,
    qty: l.qty,
    termMonths: l.termMonths,
    net: formatMoney(l.pricing.netTotalMinor, o.currency),
  })),
  netTotal: formatMoney(orderNet(o), o.currency),
});

export const contractView = (c: Omit<Contract, "doc"> & { doc?: unknown }) => ({
  id: c.id,
  number: c.number,
  kind: c.kind,
  status: c.status,
  orderId: c.orderId,
  accountId: c.accountId,
  version: c.version,
  effectiveDate: c.effectiveDate,
  parentContractId: c.parentContractId,
  amendmentId: c.amendmentId,
  signed: Boolean(c.signature),
});

export const assetView = (a: Asset) => ({
  id: a.id,
  number: a.number,
  product: a.productName,
  qty: a.qty,
  status: a.status,
  termStart: a.termStart,
  termEnd: a.termEnd,
  net: formatMoney(a.netPriceMinor, a.currency),
  config: clip(a.configSummary, 200),
});

export const amendmentView = (a: Amendment) => ({
  id: a.id,
  number: a.number,
  mode: a.mode,
  status: a.status,
  parentContractId: a.parentContractId,
  contractId: a.contractId,
  effectiveDate: a.effectiveDate,
  netChange: a.delta ? formatMoney(a.delta.totalMinor, a.delta.currency) : null,
});

export const quoteView = (r: PricedLine) => ({
  productId: r.productId,
  currency: r.currency,
  qty: r.qty,
  termMonths: r.termMonths,
  list: formatMoney(r.grossListMinor, r.currency),
  net: formatMoney(r.netTotalMinor, r.currency),
  rebate: r.rebateMinor ? formatMoney(r.rebateMinor, r.currency) : null,
  effectiveNet: formatMoney(r.effectiveNetTotalMinor, r.currency),
  steps: r.steps.map((s) => ({
    step: s.label,
    applied: s.applied,
    change: formatMoney(s.deltaMinor, r.currency),
    why: clip(s.reason, 160),
  })),
  warnings: r.warnings,
  schedule: r.schedule.map((y) => ({
    year: y.year,
    qty: y.qty,
    net: formatMoney(y.netMinor, r.currency),
    capped: y.capped,
  })),
});

/* --------------------------------- cards ---------------------------------- */

export const accountCard = (a: Account): ChatCard => ({
  kind: "account",
  id: a.id,
  title: a.name,
  subtitle: `${a.industry}, ${a.currency}`,
  status: a.customerType === "new" ? "New customer" : "Existing customer",
  facts: [`Payment terms: ${a.paymentTerms}`, `Billing contact: ${a.billingContact.name}`],
  href: `/quote-to-cash/accounts/${a.id}`,
});

export const orderCard = (o: Order): ChatCard => ({
  kind: "order",
  id: o.id,
  title: o.number,
  subtitle: `${o.lines.length} line${o.lines.length === 1 ? "" : "s"}`,
  status: o.status,
  facts: [`Net total ${formatMoney(orderNet(o), o.currency)}`],
  href: `/quote-to-cash/orders/${o.id}`,
});

export const contractCard = (
  c: Pick<Contract, "id" | "number" | "kind" | "status" | "version" | "effectiveDate">,
): ChatCard => ({
  kind: "contract",
  id: c.id,
  title: c.number,
  subtitle:
    c.kind === "amendment" ? "Amendment contract" : "Master Services Agreement and Order Form",
  status: STATUS_LABEL[c.status],
  facts: [`Version ${c.version}`, `Effective ${c.effectiveDate}`],
  href: `/quote-to-cash/contracts/${c.id}`,
});

export const amendmentCard = (a: Amendment): ChatCard => ({
  kind: "amendment",
  id: a.id,
  title: a.number,
  subtitle: a.mode === "terms" ? "Contract terms" : "Line items",
  status: a.status === "active" ? "Applied" : "Draft",
  facts: [
    `Effective ${a.effectiveDate}`,
    ...(a.delta ? [`Net change ${formatMoney(a.delta.totalMinor, a.delta.currency)}`] : []),
  ],
  href: a.contractId
    ? `/quote-to-cash/contracts/${a.contractId}`
    : `/quote-to-cash/amendments/${a.id}`,
});

export const assetCard = (a: Asset): ChatCard => ({
  kind: "asset",
  id: a.id,
  title: `${a.number} ${a.productName}`,
  status: a.status,
  facts: [`Qty ${a.qty}`, a.termEnd ? `${a.termStart} to ${a.termEnd}` : "One-time"],
  href: `/quote-to-cash/assets/${a.id}`,
});

export const quoteCard = (r: PricedLine, name: string): ChatCard => ({
  kind: "quote",
  title: `Price for ${name}`,
  subtitle: `${r.qty} unit${r.qty === 1 ? "" : "s"}${r.termMonths ? `, ${r.termMonths} months` : ""}`,
  facts: [
    `List ${formatMoney(r.grossListMinor, r.currency)}`,
    `Net ${formatMoney(r.netTotalMinor, r.currency)}`,
    ...(r.rebateMinor
      ? [`Effective after rebate ${formatMoney(r.effectiveNetTotalMinor, r.currency)}`]
      : []),
  ],
});

/** Contract text is untrusted data: bounded, with control characters removed. */
export function safeText(s: string, max: number = CHAT.maxToolOutputChars): string {
  const cleaned = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  return cleaned.length > max ? `${cleaned.slice(0, max)}\n[truncated]` : cleaned;
}
