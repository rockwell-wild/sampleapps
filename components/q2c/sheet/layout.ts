import { toCsv } from "@/lib/csv";
import { toMajor, type Currency } from "@/lib/money";
import { groupOf, optionRows } from "@/lib/orders/groups";
import { totalsOf } from "@/lib/orders/totals";
import type { Order, OrderLine } from "@/lib/orders/types";
import { listOf } from "@/lib/pricing/list";
import {
  HEADER_H,
  OPT_LINE_H,
  OPT_PAD,
  ROW_H,
  belowCost,
  discPct,
  discText,
  needsApproval,
  productOf,
  sortValue,
  type Item,
  type Row,
  type SortKey,
} from "@/components/q2c/sheet/columns";

/** Which lines the sheet shows, and in what order. Pure: the sheet memoizes these. */

export type Only = "all" | "approval" | "cost";
export interface Sort {
  key: SortKey;
  dir: "asc" | "desc";
}

/** Groups and drag to reorder only make sense in the order the lines were arranged in, unfiltered. */
export const isArranged = (sort: Sort, only: Only, query: string) =>
  sort.key === "n" && sort.dir === "asc" && only === "all" && query.trim() === "";

export function sheetRows(
  order: Order | null,
  query: string,
  only: Only,
  sort: Sort,
  arranged: boolean,
  collapsed: Set<string>,
): Row[] {
  if (!order) return [];
  const q = query.trim().toLowerCase();
  const list = order.lines
    .map((line, i) => ({ line, n: i + 1 }))
    .filter(
      ({ line }) =>
        (!q || `${line.productName} ${line.sku}`.toLowerCase().includes(q)) &&
        (only === "all" || (only === "approval" ? needsApproval(line) : belowCost(line))) &&
        !(arranged && collapsed.has(groupOf(line) ?? "")),
    );
  const dir = sort.dir === "asc" ? 1 : -1;
  return list.sort((a, b) => {
    const x = sortValue(a.line, a.n, sort.key);
    const y = sortValue(b.line, b.n, sort.key);
    return (x < y ? -1 : x > y ? 1 : 0) * dir || a.n - b.n;
  });
}

export interface SheetLayout {
  items: Item[];
  /** Top of each shown line, by row index. */
  rowTop: number[];
  height: number;
}

/** Where everything sits. Lines are a fixed height; headers and option rows add their own. */
export function sheetLayout(
  order: Order | null,
  rows: Row[],
  arranged: boolean,
  collapsed: Set<string>,
  openOpts: Set<string>,
): SheetLayout {
  const items: Item[] = [];
  const rowTop: number[] = [];
  let y = 0;
  const pushLine = (r: number, line: OrderLine) => {
    rowTop[r] = y;
    items.push({ kind: "line", r, top: y });
    y += ROW_H;
    const opts = openOpts.has(line.id) ? optionRows(line) : [];
    if (opts.length) {
      const height = OPT_PAD + opts.length * OPT_LINE_H;
      items.push({ kind: "opts", r, top: y, height });
      y += height;
    }
  };
  if (!arranged || !order) {
    rows.forEach((row, r) => pushLine(r, row.line));
  } else {
    let prev: string | null = null;
    let r = 0;
    let head: Extract<Item, { kind: "header" }> | null = null;
    for (const line of order.lines) {
      const g = groupOf(line);
      if (g && g !== prev) {
        head = {
          kind: "header",
          group: g,
          count: 0,
          net: 0,
          firstId: line.id,
          memberIds: [],
          collapsed: collapsed.has(g),
          top: y,
        };
        items.push(head);
        y += HEADER_H;
      }
      if (g && head) {
        head.count += 1;
        head.net += line.pricing.netTotalMinor;
        head.memberIds.push(line.id);
      }
      prev = g;
      if (!g || !collapsed.has(g)) pushLine(r++, line);
    }
  }
  return { items, rowTop, height: y };
}

export function sheetStats(lines: OrderLine[]) {
  const { list, net, marginBps } = totalsOf(lines);
  return {
    count: lines.length,
    list,
    net,
    margin: marginBps,
    approvals: lines.filter(needsApproval).length,
    below: lines.filter(belowCost).length,
  };
}

export interface Subtotal {
  key: string;
  label: string;
  count: number;
  list: number;
  net: number;
  margin: number | null;
}

/** The grand total first, then one subtotal per product category, sorted by name. */
export function sheetSubtotals(lines: OrderLine[]): Subtotal[] {
  const sum = (key: string, label: string, ls: OrderLine[]) => {
    const { list, net, marginBps } = totalsOf(ls);
    return {
      key,
      label,
      count: ls.length,
      list,
      net,
      margin: marginBps,
    };
  };
  const cats = [...new Set(lines.map((l) => productOf(l)?.category ?? "Other"))].sort();
  return [
    sum("all", "Grand total", lines),
    ...cats.map((c) =>
      sum(
        c,
        c,
        lines.filter((l) => (productOf(l)?.category ?? "Other") === c),
      ),
    ),
  ];
}

/** The shown rows as CSV, in the order shown. Money is in major units of the order currency. */
export function sheetCsv(rows: Row[], cur: Currency): string {
  return toCsv(
    [
      "Line",
      "SKU",
      "Product",
      "Qty",
      "Term months",
      `List (${cur})`,
      "Discount %",
      `Net (${cur})`,
      "Margin %",
    ],
    rows.map(({ line: l, n }) => [
      n,
      l.sku,
      l.productName,
      l.qty,
      l.termMonths,
      toMajor(listOf(l.pricing), cur),
      l.adjust?.periodDiscountBps?.some((b) => b > 0) ? discText(l) : discPct(l),
      toMajor(l.pricing.netTotalMinor, cur),
      l.pricing.marginBps === null ? "" : l.pricing.marginBps / 100,
    ]),
  );
}
