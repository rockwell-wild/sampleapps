import { userName } from "@/lib/access/model";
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
import { listOf } from "@/lib/pricing/list";

/** Compact views of records for the model and the chat cards. Documents and traces never go to the model. */

const clip = (s: string, n = 300) => (s.length > n ? `${s.slice(0, n)}…` : s);
const orderNet = (o: Order) => o.lines.reduce((a, l) => a + l.pricing.netTotalMinor, 0);

export const accountView = (a: Account) => ({
  id: a.id,
  owner: userName(a.ownerId),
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
  owner: userName(o.ownerId),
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

const bpsPct = (bps: number) => `${(bps / 100).toFixed(2).replace(/\.?0+$/, "")}%`;

/** How wide the "why" text of each trace step may be, richest first. `null` drops it. */
const WHY_WIDTHS: Array<number | null> = [160, 100, 60, 30, null];

/** A line with its stored qty, term and net, plus (optionally) the stored price trace. */
function lineDetail(o: Order, l: Order["lines"][number], trace: number | null | false) {
  const p = l.pricing;
  const base = {
    lineId: l.id,
    product: clip(l.productName, 80),
    sku: l.sku,
    qty: l.qty,
    termMonths: l.termMonths,
    list: formatMoney(listOf(p), o.currency),
    net: formatMoney(p.netTotalMinor, o.currency),
    ...(p.rebateMinor ? { effectiveNet: formatMoney(p.effectiveNetTotalMinor, o.currency) } : {}),
    ...(l.adjust?.discountBps
      ? {
          negotiatedDiscount: bpsPct(l.adjust.discountBps),
          ...(l.adjust.discountReason ? { discountReason: clip(l.adjust.discountReason, 80) } : {}),
        }
      : {}),
  };
  if (trace === false) return base;
  return {
    ...base,
    trace: p.steps.map((s) => ({
      step: clip(s.label, 60),
      applied: s.applied,
      change: formatMoney(s.deltaMinor, o.currency),
      running: formatMoney(s.runningMinor, o.currency),
      ...(trace === null || (!s.applied && trace < 60) ? {} : { why: clip(s.reason, trace) }),
    })),
    ...(p.warnings.length ? { warnings: p.warnings.slice(0, 3).map((w) => clip(w, 120)) } : {}),
  };
}

/**
 * An order for the model to EXPLAIN: every line with its stored qty, term and net, and the stored price
 * trace for the lines asked about (all of them for a small order). The whole result is kept under `budget`
 * characters, so it always fits the tool-result cap: the trace text is shortened step by step, then
 * traces of further lines are left out (the model can ask for one by lineId), then lines are cut.
 */
export function orderDetailView(
  o: Order,
  opts: { lineId?: string; product?: string; budget?: number } = {},
) {
  const budget = opts.budget ?? CHAT.maxToolOutputChars;
  const needle = opts.product?.trim().toLowerCase();
  const picked = o.lines.filter((l) =>
    opts.lineId
      ? l.id === opts.lineId
      : needle
        ? `${l.productName} ${l.sku}`.toLowerCase().includes(needle)
        : true,
  );
  const head = {
    id: o.id,
    number: o.number,
    status: o.status,
    accountId: o.accountId,
    currency: o.currency,
    netTotal: formatMoney(orderNet(o), o.currency),
  };
  const size = (v: unknown) => JSON.stringify(v).length;
  const note = "Some traces were left out to fit. Call get_order again with lineId for one line.";

  // With an explicit pick, prefer shorter "why" text over dropping a picked line; without one, a trace
  // for every line or none at all.
  const explicit = Boolean(opts.lineId || needle);
  const counts = explicit
    ? Array.from({ length: picked.length }, (_, k) => picked.length - k)
    : [picked.length];
  for (const n of counts) {
    for (const width of WHY_WIDTHS) {
      const traced = new Set(picked.slice(0, n).map((l) => l.id));
      const view = {
        ...head,
        lines: o.lines.map((l) => lineDetail(o, l, traced.has(l.id) ? width : false)),
        ...(n < picked.length ? { note } : {}),
      };
      if (n > 0 && size(view) <= budget) return view;
    }
  }
  // No trace fits: the summary of every line, then as many lines as fit.
  const lines: ReturnType<typeof lineDetail>[] = [];
  for (const l of o.lines) {
    const next = [...lines, lineDetail(o, l, false)];
    if (size({ ...head, lines: next, note }) > budget) break;
    lines.push(next[next.length - 1]!);
  }
  return {
    ...head,
    lines,
    note:
      lines.length < o.lines.length
        ? `Showing ${lines.length} of ${o.lines.length} lines. Use lineId or product to pick one.`
        : note,
  };
}

export const contractView = (c: Omit<Contract, "doc"> & { doc?: unknown }) => ({
  id: c.id,
  owner: userName(c.ownerId),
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
  list: formatMoney(listOf(r), r.currency),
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
    `List ${formatMoney(listOf(r), r.currency)}`,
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
