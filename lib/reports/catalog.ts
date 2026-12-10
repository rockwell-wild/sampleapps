import { userName } from "@/lib/access/model";
import type { Account } from "@/lib/accounts/schema";
import type { Amendment } from "@/lib/amendments/types";
import type { Asset } from "@/lib/assets/types";
import { PRODUCTS } from "@/lib/catalog";
import type { Contract } from "@/lib/contracts/types";
import { toUsdMinor } from "@/lib/money";
import type { ObjectDef, ObjectRecord } from "@/lib/objects/types";
import type { Obligation } from "@/lib/obligations/types";
import { dueInfo } from "@/lib/obligations/types";
import { approvalState } from "@/lib/orders/approval";
import type { Order } from "@/lib/orders/types";
import type { FieldMeta, Row, SourceMeta } from "./types";
import { listOf } from "@/lib/pricing/list";

/** Everything a report can read. Loaded once per run. */
export interface ReportData {
  accounts: Account[];
  orders: Order[];
  contracts: Contract[];
  amendments: Amendment[];
  assets: Asset[];
  obligations: Obligation[];
  objects: { def: ObjectDef; records: ObjectRecord[] }[];
}

export const EMPTY_DATA: ReportData = {
  accounts: [],
  orders: [],
  contracts: [],
  amendments: [],
  assets: [],
  obligations: [],
  objects: [],
};

export const STANDARD_SOURCES = [
  "orders",
  "lines",
  "contracts",
  "amendments",
  "assets",
  "accounts",
  "obligations",
] as const;
export const OBJECT_SOURCE = /^obj:obj_[a-z0-9]{8}$/;

export const ORDER_STATUSES = [
  "Draft",
  "Needs approval",
  "Approval pending",
  "Approved",
  "Rejected",
  "Closed won",
];
export const CLOSED_WON = "Closed won";

export const orderStatus = (o: Order): string => {
  if (o.contractId) return CLOSED_WON;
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
const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1).replace(/_/g, " ") : s);
const categoryOf = (productId: string) =>
  PRODUCTS.find((p) => p.id === productId)?.category ?? "Other";
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const day = (iso: string) => iso.slice(0, 10);
const yesNo = (b: boolean) => (b ? "Yes" : "No");

const f = (id: string, label: string, kind: FieldMeta["kind"]): FieldMeta => ({ id, label, kind });
const ACCOUNT_FIELDS = [f("account", "Account", "text"), f("industry", "Industry", "text")];
const OWNER = f("owner", "Owner", "text");

const SOURCES: Record<(typeof STANDARD_SOURCES)[number], SourceMeta> = {
  orders: {
    id: "orders",
    label: "Orders",
    dateField: "created",
    formulas: ["wdisc", "wmargin"],
    fields: [
      f("number", "Order", "text"),
      ...ACCOUNT_FIELDS,
      OWNER,
      f("status", "Stage", "text"),
      f("currency", "Currency", "text"),
      f("renewal", "Renewal", "text"),
      f("created", "Created", "date"),
      f("lines", "Lines", "number"),
      f("list", "List price (USD)", "money"),
      f("net", "Net value (USD)", "money"),
      f("cost", "Cost (USD)", "money"),
      f("discount", "Discount", "percent"),
      f("margin", "Margin", "percent"),
    ],
  },
  lines: {
    id: "lines",
    label: "Order lines",
    dateField: "created",
    formulas: ["wdisc", "wmargin"],
    fields: [
      f("order", "Order", "text"),
      ...ACCOUNT_FIELDS,
      OWNER,
      f("status", "Stage", "text"),
      f("product", "Product", "text"),
      f("category", "Category", "text"),
      f("sku", "SKU", "text"),
      f("created", "Created", "date"),
      f("qty", "Quantity", "number"),
      f("term", "Term (months)", "number"),
      f("list", "List price (USD)", "money"),
      f("net", "Net value (USD)", "money"),
      f("cost", "Cost (USD)", "money"),
      f("discount", "Discount", "percent"),
      f("margin", "Margin", "percent"),
    ],
  },
  contracts: {
    id: "contracts",
    label: "Contracts",
    dateField: "effective",
    formulas: [],
    fields: [
      f("number", "Contract", "text"),
      ...ACCOUNT_FIELDS,
      OWNER,
      f("status", "Status", "text"),
      f("kind", "Type", "text"),
      f("effective", "Effective date", "date"),
      f("created", "Created", "date"),
      f("version", "Version", "number"),
      f("net", "Order value (USD)", "money"),
    ],
  },
  amendments: {
    id: "amendments",
    label: "Amendments",
    dateField: "effective",
    formulas: [],
    fields: [
      f("number", "Amendment", "text"),
      ...ACCOUNT_FIELDS,
      f("status", "Status", "text"),
      f("mode", "Mode", "text"),
      f("effective", "Effective date", "date"),
      f("created", "Created", "date"),
      f("net", "Change in value (USD)", "money"),
    ],
  },
  assets: {
    id: "assets",
    label: "Assets",
    dateField: "termEnd",
    formulas: [],
    fields: [
      f("number", "Asset", "text"),
      ...ACCOUNT_FIELDS,
      f("product", "Product", "text"),
      f("category", "Category", "text"),
      f("status", "Status", "text"),
      f("termStart", "Term start", "date"),
      f("termEnd", "Term end", "date"),
      f("term", "Term (months)", "number"),
      f("qty", "Quantity", "number"),
      f("net", "Net value (USD)", "money"),
    ],
  },
  accounts: {
    id: "accounts",
    label: "Accounts",
    dateField: "created",
    formulas: [],
    fields: [
      f("account", "Account", "text"),
      f("industry", "Industry", "text"),
      OWNER,
      f("country", "Country", "text"),
      f("currency", "Currency", "text"),
      f("terms", "Payment terms", "text"),
      f("customerType", "Customer type", "text"),
      f("created", "Created", "date"),
      f("orders", "Orders", "number"),
      f("won", "Closed won (USD)", "money"),
      f("open", "Open pipeline (USD)", "money"),
      f("assets", "Active assets", "number"),
    ],
  },
  obligations: {
    id: "obligations",
    label: "Obligations",
    dateField: "due",
    formulas: [],
    fields: [
      f("number", "Obligation", "text"),
      f("title", "Title", "text"),
      f("type", "Type", "text"),
      f("status", "Status", "text"),
      f("priority", "Priority", "text"),
      f("owner", "Owner", "text"),
      f("overdue", "Overdue", "text"),
      f("due", "Due date", "date"),
      f("created", "Created", "date"),
      f("completed", "Completed", "date"),
    ],
  },
};

/** Default detail columns per source, used when a report picks none. */
export const DEFAULT_COLUMNS: Record<string, string[]> = {
  orders: ["number", "account", "status", "created", "net", "discount"],
  lines: ["order", "account", "product", "qty", "net", "discount"],
  contracts: ["number", "account", "status", "effective", "net"],
  amendments: ["number", "account", "status", "mode", "effective", "net"],
  assets: ["number", "account", "product", "status", "termEnd", "net"],
  accounts: ["account", "industry", "country", "orders", "won", "open"],
  obligations: ["number", "title", "status", "priority", "due", "overdue"],
};

const customFieldKind = (t: string): FieldMeta["kind"] =>
  t === "number" ? "number" : t === "currency" ? "money" : t === "date" ? "date" : "text";

/** The shape of a source, or null when it does not exist. Custom objects are sources too. */
export function sourceMeta(id: string, objects: ObjectDef[] = []): SourceMeta | null {
  if (id in SOURCES) return SOURCES[id as keyof typeof SOURCES];
  if (!OBJECT_SOURCE.test(id)) return null;
  const def = objects.find((o) => `obj:${o.id}` === id);
  if (!def) return null;
  return {
    id,
    label: def.plural,
    dateField: "created",
    formulas: [],
    fields: [
      f("name", def.label, "text"),
      ...def.fields.map((x) => f(`f_${x.id}`, x.label, customFieldKind(x.type))),
      f("created", "Created", "date"),
    ],
  };
}

export function allSources(objects: ObjectDef[]): SourceMeta[] {
  return [
    ...STANDARD_SOURCES.map((s) => SOURCES[s]),
    ...objects.map((o) => sourceMeta(`obj:${o.id}`, objects)!),
  ];
}

/**
 * An order's money in USD, converted line by line and then summed, the same way the lines report
 * converts. Converting the order's sum once instead would round differently, so the orders,
 * contracts and accounts reports could disagree with the lines report by a cent per line.
 */
type LinePricing = Order["lines"][number]["pricing"];
const orderUsd = (o: Order, pick: (p: LinePricing) => number) =>
  sum(o.lines.map((l) => toUsdMinor(pick(l.pricing), o.currency)));

/** One row per record, with the money converted to USD and the status in words. */
export function buildRows(id: string, d: ReportData): Row[] {
  const acct = new Map(d.accounts.map((a) => [a.id, a]));
  const ord = new Map(d.orders.map((o) => [o.id, o]));
  const who = (accountId: string) => ({
    account: acct.get(accountId)?.name ?? "Unknown account",
    industry: acct.get(accountId)?.industry ?? "Unknown",
  });
  const ratio = (num: number, den: number) => (den > 0 ? Math.round((num / den) * 10_000) : null);
  switch (id) {
    case "orders":
      return d.orders.map((o) => {
        const list = orderUsd(o, listOf);
        const net = orderUsd(o, (p) => p.netTotalMinor);
        const cost = orderUsd(o, (p) => p.costTotalMinor);
        return {
          number: o.number,
          ...who(o.accountId),
          owner: userName(o.ownerId),
          status: orderStatus(o),
          currency: o.currency,
          renewal: yesNo(Boolean(o.renewsContractId)),
          created: day(o.createdAt),
          lines: o.lines.length,
          list,
          net,
          cost,
          discount: list > 0 ? ratio(list - net, list) : null,
          margin: ratio(net - cost, net),
        };
      });
    case "lines":
      return d.orders.flatMap((o) => {
        const usd = (n: number) => toUsdMinor(n, o.currency);
        const status = orderStatus(o);
        return o.lines.map((l) => {
          const list = usd(listOf(l.pricing));
          const net = usd(l.pricing.netTotalMinor);
          const cost = usd(l.pricing.costTotalMinor);
          return {
            order: o.number,
            ...who(o.accountId),
            owner: userName(o.ownerId),
            status,
            product: l.productName,
            category: categoryOf(l.productId),
            sku: l.sku,
            created: day(o.createdAt),
            qty: l.qty,
            term: l.termMonths,
            list,
            net,
            cost,
            discount: list > 0 ? ratio(list - net, list) : null,
            margin: ratio(net - cost, net),
          };
        });
      });
    case "contracts":
      return d.contracts.map((c) => {
        const o = ord.get(c.orderId);
        return {
          number: c.number,
          ...who(c.accountId),
          owner: userName(c.ownerId),
          status: CONTRACT_STATUS[c.status] ?? cap(c.status),
          kind: cap(c.kind),
          effective: day(c.effectiveDate),
          created: day(c.createdAt),
          version: c.version,
          net: o ? orderUsd(o, (p) => p.netTotalMinor) : 0,
        };
      });
    case "amendments":
      return d.amendments.map((a) => {
        const cur = a.delta?.currency ?? "USD";
        return {
          number: a.number,
          ...who(a.accountId),
          status: a.status === "active" ? "Applied" : "Draft",
          mode: cap(a.mode),
          effective: day(a.effectiveDate),
          created: day(a.createdAt),
          net: a.delta ? toUsdMinor(a.delta.totalMinor, cur) : 0,
        };
      });
    case "assets":
      return d.assets.map((a) => ({
        number: a.number,
        ...who(a.accountId),
        product: a.productName,
        category: categoryOf(a.productId),
        status: a.status === "active" ? "Active" : "Removed",
        termStart: day(a.termStart),
        termEnd: a.termEnd ? day(a.termEnd) : null,
        term: a.termMonths,
        qty: a.qty,
        net: toUsdMinor(a.netPriceMinor, a.currency),
      }));
    case "accounts": {
      const won = new Map<string, number>();
      const open = new Map<string, number>();
      const count = new Map<string, number>();
      for (const o of d.orders) {
        const net = orderUsd(o, (p) => p.netTotalMinor);
        const m = o.contractId ? won : open;
        m.set(o.accountId, (m.get(o.accountId) ?? 0) + net);
        count.set(o.accountId, (count.get(o.accountId) ?? 0) + 1);
      }
      const live = new Map<string, number>();
      for (const a of d.assets)
        if (a.status === "active") live.set(a.accountId, (live.get(a.accountId) ?? 0) + 1);
      return d.accounts.map((a) => ({
        account: a.name,
        industry: a.industry,
        owner: userName(a.ownerId),
        country: a.address.country,
        currency: a.currency,
        terms: a.paymentTerms,
        customerType: cap(a.customerType),
        created: day(a.createdAt),
        orders: count.get(a.id) ?? 0,
        won: won.get(a.id) ?? 0,
        open: open.get(a.id) ?? 0,
        assets: live.get(a.id) ?? 0,
      }));
    }
    case "obligations": {
      const today = new Date().toISOString().slice(0, 10);
      return d.obligations.map((o) => ({
        number: o.number,
        title: o.title,
        type: cap(o.type),
        status: cap(o.status),
        priority: cap(o.priority),
        owner: o.owner,
        overdue: yesNo(dueInfo(o, today).overdue),
        due: o.dueDate,
        created: day(o.createdAt),
        completed: o.completedAt ? day(o.completedAt) : null,
      }));
    }
  }
  const def = d.objects.find((o) => `obj:${o.def.id}` === id);
  if (!def) return [];
  const names = new Map(d.accounts.map((a) => [a.id, a.name]));
  return def.records.map((r) => {
    const row: Row = { name: r.name, created: day(r.createdAt) };
    for (const fd of def.def.fields) {
      const v = r.values[fd.id] ?? null;
      row[`f_${fd.id}`] =
        v === null
          ? null
          : fd.type === "currency"
            ? Math.round(Number(v) * 100)
            : fd.type === "number"
              ? Number(v)
              : fd.type === "checkbox"
                ? yesNo(v === true)
                : fd.type === "lookup"
                  ? (names.get(String(v)) ?? "Unknown account")
                  : fd.type === "date"
                    ? String(v)
                    : String(v);
    }
    return row;
  });
}
