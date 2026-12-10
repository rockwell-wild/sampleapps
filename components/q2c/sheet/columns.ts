import { PRODUCTS } from "@/lib/catalog";
import { deepestDiscountBps, discountSummary, exceedsLimit } from "@/lib/orders/approval";
import type { OrderLine } from "@/lib/orders/types";
import { listOf } from "@/lib/pricing/list";
import type { PriceAdjust } from "@/lib/pricing/types";

/** Columns, row geometry and per-line values of the pricing sheet. Pure: no React, no fetches. */

export const ROW_H = 40;
export const OVERSCAN = 8;
export const HEADER_H = 36;
export const OPT_LINE_H = 22;
export const OPT_PAD = 14;

/** One thing drawn in the grid body: a group header, a line, or the options under a line. */
export type Item =
  | {
      kind: "header";
      group: string;
      count: number;
      net: number;
      firstId: string;
      memberIds: string[];
      collapsed: boolean;
      top: number;
    }
  | { kind: "line"; r: number; top: number }
  | { kind: "opts"; r: number; top: number; height: number };
export const itemHeight = (it: Item) =>
  it.kind === "header" ? HEADER_H : it.kind === "opts" ? it.height : ROW_H;

export type SortKey =
  | "n"
  | "product"
  | "qty"
  | "term"
  | "list"
  | "disc"
  | "net"
  | "margin"
  | "cost"
  | "profit"
  | "uplift"
  | "category";
export interface Col {
  id: string;
  label: string;
  width: number;
  align?: "right";
  sort?: SortKey;
  edit?: "qty" | "term" | "disc" | "uplift" | "billing";
  /** Optional columns can be hidden from the view menu. */
  optional?: boolean;
}
export const ALL_COLS: Col[] = [
  { id: "sel", label: "Select", width: 44 },
  { id: "n", label: "#", width: 56, sort: "n", align: "right" },
  { id: "product", label: "Product", width: 250, sort: "product" },
  { id: "qty", label: "Qty", width: 96, sort: "qty", align: "right", edit: "qty" },
  { id: "term", label: "Term (months)", width: 120, sort: "term", align: "right", edit: "term" },
  { id: "list", label: "List", width: 130, sort: "list", align: "right" },
  { id: "disc", label: "Discount %", width: 110, sort: "disc", align: "right", edit: "disc" },
  { id: "net", label: "Net", width: 140, sort: "net", align: "right" },
  { id: "margin", label: "Margin", width: 90, sort: "margin", align: "right" },
  {
    id: "category",
    label: "Category",
    width: 110,
    sort: "category",
    optional: true,
  },
  {
    id: "uplift",
    label: "Renewal uplift %",
    width: 140,
    sort: "uplift",
    align: "right",
    edit: "uplift",
    optional: true,
  },
  { id: "ramp", label: "Ramp", width: 150, optional: true },
  {
    id: "billing",
    label: "Billing",
    width: 100,
    edit: "billing",
    optional: true,
  },
  { id: "cost", label: "Cost", width: 120, sort: "cost", align: "right", optional: true },
  {
    id: "profit",
    label: "Margin amount",
    width: 130,
    sort: "profit",
    align: "right",
    optional: true,
  },
  { id: "flag", label: "Flags", width: 150 },
  { id: "terms", label: "Terms", width: 90 },
];
export const DEFAULT_HIDDEN = ["category", "uplift", "ramp", "billing", "cost", "profit"];
export const VIEW_KEY = "q2c:sheet:hidden-columns";

export function loadHidden(): string[] {
  if (typeof window === "undefined") return DEFAULT_HIDDEN;
  try {
    const raw = window.localStorage.getItem(VIEW_KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    if (Array.isArray(v)) return v.filter((x): x is string => typeof x === "string");
  } catch {
    /* fall through to the default view */
  }
  return DEFAULT_HIDDEN;
}

export function saveHidden(next: string[]) {
  try {
    window.localStorage.setItem(VIEW_KEY, JSON.stringify(next));
  } catch {
    /* the view still works for this visit */
  }
}

export const productOf = (l: OrderLine) => PRODUCTS.find((p) => p.id === l.productId);
export const upliftPct = (l: OrderLine) => {
  const u = productOf(l)?.uplift;
  return u ? (l.adjust?.upliftAnnualBps ?? u.annualBps) / 100 : null;
};
export const billingOf = (l: OrderLine) =>
  l.termMonths > 12 || l.adjust?.billing ? (l.adjust?.billing ?? "annual") : null;

export const discPct = (l: OrderLine) => (l.adjust?.discountBps ?? 0) / 100;
/** What the Discount % cell shows: the flat discount, or the per-period discounts of a ramp. */
export const discText = (l: OrderLine) => discountSummary(l);
export const needsApproval = (l: OrderLine) => exceedsLimit(l);
export const belowCost = (l: OrderLine) => l.pricing.netTotalMinor < l.pricing.costTotalMinor;

export function sortValue(l: OrderLine, n: number, k: SortKey): number | string {
  switch (k) {
    case "n":
      return n;
    case "product":
      return l.productName.toLowerCase();
    case "qty":
      return l.qty;
    case "term":
      return l.termMonths;
    case "list":
      return listOf(l.pricing);
    case "disc":
      return deepestDiscountBps(l);
    case "net":
      return l.pricing.netTotalMinor;
    case "margin":
      return l.pricing.marginBps ?? -1e9;
    case "cost":
      return l.pricing.costTotalMinor;
    case "profit":
      return l.pricing.netTotalMinor - l.pricing.costTotalMinor;
    case "uplift":
      return upliftPct(l) ?? -1;
    case "category":
      return productOf(l)?.category ?? "";
  }
}

export interface Row {
  line: OrderLine;
  n: number;
}

/** The line's adjust with its flat discount set to `pct` percent (0 clears it), or null when nothing is left. */
export function withDiscount(l: OrderLine, pct: number): PriceAdjust | null {
  const bps = Math.round(pct * 100);
  const { discountBps: _d, discountReason: _r, ...rest } = l.adjust ?? {};
  void _d;
  void _r;
  const next: PriceAdjust = {
    ...rest,
    ...(bps > 0 ? { discountBps: bps, discountReason: l.adjust?.discountReason } : {}),
  };
  if (next.discountReason === undefined) delete next.discountReason;
  return Object.keys(next).length ? next : null;
}

/** Whether a cell can be edited in place. */
export function canEdit(col: Col | undefined, l: OrderLine | undefined, locked: boolean): boolean {
  if (!col?.edit || !l || locked) return false;
  if (col.edit === "term") return l.termMonths > 0;
  if (col.edit === "uplift") return upliftPct(l) !== null;
  if (col.edit === "billing") return l.termMonths > 12;
  if (col.edit === "disc") return true;
  return true;
}

/** The text an editable cell starts with when editing begins. */
export const cellValue = (l: OrderLine, c: Col) =>
  c.edit === "qty"
    ? String(l.qty)
    : c.edit === "term"
      ? String(l.termMonths)
      : c.edit === "uplift"
        ? String(upliftPct(l) ?? "")
        : c.edit === "billing"
          ? (billingOf(l) ?? "annual")
          : String(discPct(l) || "");

export function toggleIn(set: Set<string>, key: string): Set<string> {
  const n = new Set(set);
  if (n.has(key)) n.delete(key);
  else n.add(key);
  return n;
}
