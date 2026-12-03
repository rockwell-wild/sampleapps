import type { Account } from "@/lib/accounts/schema";
import type { Amendment } from "@/lib/amendments/types";
import type { Asset } from "@/lib/assets/types";
import { PRODUCTS } from "@/lib/catalog";
import type { Contract } from "@/lib/contracts/types";
import { formatBps, formatMoney, toUsdMinor } from "@/lib/money";
import { approvalState } from "@/lib/orders/approval";
import type { Order } from "@/lib/orders/types";
import type { Cell, Sheet } from "@/lib/xlsx";

export const SOURCES = {
  orders: "Orders",
  lines: "Order lines",
  contracts: "Contracts",
  amendments: "Amendments",
  assets: "Assets",
} as const;
export type Source = keyof typeof SOURCES;
export const MEASURES = {
  count: "Count",
  net: "Value (USD)",
  discount: "Average discount",
  margin: "Margin",
} as const;
export type Measure = keyof typeof MEASURES;
export const GROUPS = {
  none: "Total (no grouping)",
  status: "Status",
  account: "Account",
  industry: "Industry",
  category: "Product category",
  month: "Month",
  currency: "Currency",
} as const;
export type Group = keyof typeof GROUPS;
export const VIEWS = { kpi: "Number", bar: "Bars", column: "Columns", table: "Table" } as const;
export type View = keyof typeof VIEWS;

export const STATUSES: Record<Source, string[]> = {
  orders: ["Draft", "Needs approval", "Approval pending", "Approved", "Rejected", "Closed won"],
  lines: ["Draft", "Needs approval", "Approval pending", "Approved", "Rejected", "Closed won"],
  contracts: ["Draft", "In review", "Approved", "Signed", "Active"],
  amendments: ["Draft", "Applied"],
  assets: ["Active", "Removed"],
};
export const OPEN = "Open (not closed won)";

/** What each source can be measured by and grouped by. */
export const CAPS: Record<Source, { measures: Measure[]; groups: Group[] }> = {
  orders: {
    measures: ["count", "net", "discount", "margin"],
    groups: ["none", "status", "account", "industry", "month", "currency"],
  },
  lines: {
    measures: ["count", "net", "discount", "margin"],
    groups: ["none", "status", "account", "industry", "category", "month", "currency"],
  },
  contracts: {
    measures: ["count", "net"],
    groups: ["none", "status", "account", "industry", "month", "currency"],
  },
  amendments: {
    measures: ["count", "net"],
    groups: ["none", "status", "account", "industry", "month", "currency"],
  },
  assets: {
    measures: ["count", "net"],
    groups: ["none", "status", "account", "industry", "category", "month", "currency"],
  },
};

export interface Widget {
  id: string;
  title: string;
  source: Source;
  measure: Measure;
  group: Group;
  /** "" for any, a status label, or OPEN. */
  status: string;
  view: View;
  size: "half" | "full";
}

export interface Dataset {
  orders: Order[];
  contracts: Contract[];
  amendments: Amendment[];
  assets: Asset[];
  accounts: Account[];
}

interface Fact {
  source: Source;
  status: string;
  account: string;
  industry: string;
  category: string;
  month: string;
  currency: string;
  count: number;
  netUsd: number;
  listUsd: number;
  costUsd: number;
}

const orderStatus = (o: Order): string => {
  if (o.contractId) return "Closed won";
  switch (approvalState(o)) {
    case "required":
      return "Needs approval";
    case "pending":
      return "Approval pending";
    case "approved":
      return "Approved";
    case "rejected":
      return "Rejected";
    default:
      return "Draft";
  }
};
const CONTRACT_STATUS: Record<string, string> = {
  draft: "Draft",
  in_review: "In review",
  approved: "Approved",
  signed: "Signed",
  active: "Active",
};
const categoryOf = (productId: string) =>
  PRODUCTS.find((p) => p.id === productId)?.category ?? "Other";
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

export function buildFacts(d: Dataset): Fact[] {
  const acct = new Map(d.accounts.map((a) => [a.id, a]));
  const ord = new Map(d.orders.map((o) => [o.id, o]));
  const who = (id: string) => ({
    account: acct.get(id)?.name ?? "Unknown account",
    industry: acct.get(id)?.industry ?? "Unknown",
  });
  const base = { count: 1, listUsd: 0, costUsd: 0 };
  const facts: Fact[] = [];
  for (const o of d.orders) {
    const status = orderStatus(o);
    const usd = (n: number) => toUsdMinor(n, o.currency);
    facts.push({
      ...base,
      source: "orders",
      status,
      ...who(o.accountId),
      category: "Mixed",
      month: o.createdAt.slice(0, 7),
      currency: o.currency,
      netUsd: usd(sum(o.lines.map((l) => l.pricing.netTotalMinor))),
      listUsd: usd(sum(o.lines.map((l) => l.pricing.grossListMinor))),
      costUsd: usd(sum(o.lines.map((l) => l.pricing.costTotalMinor))),
    });
    for (const l of o.lines)
      facts.push({
        ...base,
        source: "lines",
        status,
        ...who(o.accountId),
        category: categoryOf(l.productId),
        month: o.createdAt.slice(0, 7),
        currency: o.currency,
        netUsd: usd(l.pricing.netTotalMinor),
        listUsd: usd(l.pricing.grossListMinor),
        costUsd: usd(l.pricing.costTotalMinor),
      });
  }
  for (const c of d.contracts) {
    const o = ord.get(c.orderId);
    facts.push({
      ...base,
      source: "contracts",
      status: CONTRACT_STATUS[c.status] ?? c.status,
      ...who(c.accountId),
      category: "Mixed",
      month: c.effectiveDate.slice(0, 7),
      currency: o?.currency ?? "USD",
      netUsd: o ? toUsdMinor(sum(o.lines.map((l) => l.pricing.netTotalMinor)), o.currency) : 0,
      listUsd: 0,
      costUsd: 0,
    });
  }
  for (const a of d.amendments) {
    const cur = a.delta?.currency ?? "USD";
    facts.push({
      ...base,
      source: "amendments",
      status: a.status === "active" ? "Applied" : "Draft",
      ...who(a.accountId),
      category: "Mixed",
      month: a.createdAt.slice(0, 7),
      currency: cur,
      netUsd: a.delta ? toUsdMinor(a.delta.totalMinor, cur) : 0,
      listUsd: 0,
      costUsd: 0,
    });
  }
  for (const a of d.assets)
    facts.push({
      ...base,
      source: "assets",
      status: a.status === "active" ? "Active" : "Removed",
      ...who(a.accountId),
      category: categoryOf(a.productId),
      month: a.termStart.slice(0, 7),
      currency: a.currency,
      netUsd: toUsdMinor(a.netPriceMinor, a.currency),
      listUsd: 0,
      costUsd: 0,
    });
  return facts;
}

export interface ResultRow {
  label: string;
  value: number | null;
  text: string;
}
export interface WidgetResult {
  rows: ResultRow[];
  /** The value over everything the widget covers. */
  total: ResultRow;
  empty: boolean;
}

const MAX_ROWS = 10;

function measureOf(m: Measure, fs: Fact[]): number | null {
  const net = sum(fs.map((f) => f.netUsd));
  switch (m) {
    case "count":
      return fs.length;
    case "net":
      return net;
    case "discount": {
      const list = sum(fs.map((f) => f.listUsd));
      return list > 0 ? Math.round(((list - net) / list) * 10_000) : null;
    }
    case "margin":
      return net > 0 ? Math.round(((net - sum(fs.map((f) => f.costUsd))) / net) * 10_000) : null;
  }
}
const show = (m: Measure, v: number | null) =>
  v === null
    ? "n/a"
    : m === "count"
      ? v.toLocaleString("en-US")
      : m === "net"
        ? formatMoney(v, "USD")
        : formatBps(v);

export function compute(w: Widget, facts: Fact[]): WidgetResult {
  const fs = facts.filter(
    (f) =>
      f.source === w.source &&
      (!w.status || (w.status === OPEN ? f.status !== "Closed won" : f.status === w.status)),
  );
  const row = (label: string, xs: Fact[]): ResultRow => {
    const value = measureOf(w.measure, xs);
    return { label, value, text: show(w.measure, value) };
  };
  const total = row("Total", fs);
  if (w.group === "none" || !fs.length) return { rows: [], total, empty: fs.length === 0 };
  const groups = new Map<string, Fact[]>();
  for (const f of fs) {
    const k = f[w.group];
    groups.set(k, [...(groups.get(k) ?? []), f]);
  }
  let rows = [...groups.entries()].map(([k, xs]) => row(k, xs));
  if (w.group === "month") rows.sort((a, b) => a.label.localeCompare(b.label));
  else if (w.group === "status")
    rows.sort((a, b) => STATUSES[w.source].indexOf(a.label) - STATUSES[w.source].indexOf(b.label));
  else rows.sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity));
  if (w.group !== "month" && w.group !== "status") rows = rows.slice(0, MAX_ROWS);
  else rows = rows.slice(-24);
  return { rows, total, empty: false };
}

const SEEDED_ID = "w";
export const DEFAULT_WIDGETS: Widget[] = [
  {
    id: `${SEEDED_ID}1`,
    title: "Open pipeline",
    source: "orders",
    measure: "net",
    group: "none",
    status: OPEN,
    view: "kpi",
    size: "half",
  },
  {
    id: `${SEEDED_ID}2`,
    title: "Closed won",
    source: "orders",
    measure: "net",
    group: "none",
    status: "Closed won",
    view: "kpi",
    size: "half",
  },
  {
    id: `${SEEDED_ID}3`,
    title: "Average discount, closed won",
    source: "orders",
    measure: "discount",
    group: "none",
    status: "Closed won",
    view: "kpi",
    size: "half",
  },
  {
    id: `${SEEDED_ID}4`,
    title: "Awaiting approval",
    source: "orders",
    measure: "count",
    group: "none",
    status: "Needs approval",
    view: "kpi",
    size: "half",
  },
  {
    id: `${SEEDED_ID}5`,
    title: "Orders by stage",
    source: "orders",
    measure: "net",
    group: "status",
    status: "",
    view: "bar",
    size: "half",
  },
  {
    id: `${SEEDED_ID}6`,
    title: "Closed won by month",
    source: "orders",
    measure: "net",
    group: "month",
    status: "Closed won",
    view: "column",
    size: "half",
  },
  {
    id: `${SEEDED_ID}7`,
    title: "Discount by category, closed won",
    source: "lines",
    measure: "discount",
    group: "category",
    status: "Closed won",
    view: "bar",
    size: "half",
  },
  {
    id: `${SEEDED_ID}8`,
    title: "Contracts by status",
    source: "contracts",
    measure: "count",
    group: "status",
    status: "",
    view: "table",
    size: "half",
  },
];

const MAX_WIDGETS = 24;
const isKey = <T extends string>(o: Record<T, unknown>, v: unknown): v is T =>
  typeof v === "string" && v in o;

/** Accepts only well-formed saved widgets; anything else is dropped, so a bad save never breaks the page. */
export function sanitizeWidgets(raw: unknown): Widget[] | null {
  if (!Array.isArray(raw)) return null;
  const out: Widget[] = [];
  const ids = new Set<string>();
  for (const r of raw.slice(0, MAX_WIDGETS)) {
    if (!r || typeof r !== "object") continue;
    const w = r as Record<string, unknown>;
    if (!isKey(SOURCES, w.source) || !isKey(MEASURES, w.measure) || !isKey(GROUPS, w.group))
      continue;
    if (!isKey(VIEWS, w.view)) continue;
    const caps = CAPS[w.source];
    if (!caps.measures.includes(w.measure) || !caps.groups.includes(w.group)) continue;
    const id = typeof w.id === "string" && w.id && !ids.has(w.id) ? w.id.slice(0, 40) : null;
    if (!id) continue;
    const status =
      typeof w.status === "string" && (w.status === OPEN || STATUSES[w.source].includes(w.status))
        ? w.status
        : "";
    ids.add(id);
    out.push({
      id,
      title:
        typeof w.title === "string" && w.title.trim() ? w.title.trim().slice(0, 60) : "Untitled",
      source: w.source,
      measure: w.measure,
      group: w.group,
      status,
      view: w.group === "none" ? "kpi" : w.view === "kpi" ? "bar" : w.view,
      size: w.size === "full" ? "full" : "half",
    });
  }
  return out;
}

const major = (usdMinor: number) => usdMinor / 100;

/** One sheet per widget plus the detail behind it, ready for buildXlsx. */
export function workbookSheets(
  widgets: Widget[],
  results: Map<string, WidgetResult>,
  d: Dataset,
): Sheet[] {
  const cell = (m: Measure, v: number | null): Cell =>
    v === null
      ? null
      : m === "count"
        ? { n: v, fmt: "int" }
        : m === "net"
          ? { n: major(v), fmt: "money" }
          : { n: v / 10_000, fmt: "pct" };
  const sheets: Sheet[] = [
    {
      name: "Summary",
      header: true,
      widths: [34, 14, 20, 20, 16],
      rows: [
        ["Widget", "Source", "Measure", "Status filter", "Value"],
        ...widgets
          .filter((w) => w.group === "none")
          .map((w): Cell[] => [
            w.title,
            SOURCES[w.source],
            MEASURES[w.measure],
            w.status || "Any",
            cell(w.measure, results.get(w.id)?.total.value ?? null),
          ]),
      ],
    },
    ...widgets
      .filter((w) => w.group !== "none")
      .map((w): Sheet => {
        const r = results.get(w.id);
        return {
          name: w.title,
          header: true,
          widths: [30, 18],
          rows: [
            [
              GROUPS[w.group],
              `${MEASURES[w.measure]}, ${SOURCES[w.source].toLowerCase()}${w.status ? `, ${w.status}` : ""}`,
            ],
            ...(r?.rows ?? []).map((x): Cell[] => [x.label, cell(w.measure, x.value)]),
            ["Total", cell(w.measure, r?.total.value ?? null)],
          ],
        };
      }),
  ];
  const acct = new Map(d.accounts.map((a) => [a.id, a.name]));
  sheets.push({
    name: "Orders detail",
    header: true,
    widths: [12, 28, 18, 10, 14, 14, 12, 12, 8],
    rows: [
      ["Order", "Account", "Status", "Currency", "List", "Net", "Discount", "Margin", "Lines"],
      ...d.orders.map((o): Cell[] => {
        const list = sum(o.lines.map((l) => l.pricing.grossListMinor));
        const net = sum(o.lines.map((l) => l.pricing.netTotalMinor));
        const cost = sum(o.lines.map((l) => l.pricing.costTotalMinor));
        return [
          o.number,
          acct.get(o.accountId) ?? "",
          orderStatus(o),
          o.currency,
          { n: list / 10 ** (o.currency === "JPY" ? 0 : 2), fmt: "money" },
          { n: net / 10 ** (o.currency === "JPY" ? 0 : 2), fmt: "money" },
          list > 0 ? { n: (list - net) / list, fmt: "pct" } : null,
          net > 0 ? { n: (net - cost) / net, fmt: "pct" } : null,
          { n: o.lines.length, fmt: "int" },
        ];
      }),
    ],
  });
  return sheets;
}
