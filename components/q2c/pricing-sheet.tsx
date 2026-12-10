"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardPaste,
  Columns3,
  Crosshair,
  Download,
  FolderMinus,
  FolderPlus,
  GripVertical,
  Percent,
  Sparkles,
  Trash2,
  TrendingUp,
  Wand2,
} from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { SheetCart } from "@/components/q2c/cart/cart-panel";
import { RampPanel } from "@/components/q2c/ramp-panel";
import { PricePlanner } from "@/components/q2c/price-planner";
import { LinePricingDialog } from "@/components/q2c/line-pricing-dialog";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/field";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import { isOrderOpen } from "@/lib/orders/lock";
import { loadContractRefs, type ContractRef } from "@/components/q2c/order-contracts";
import { PRODUCTS, getProduct } from "@/lib/catalog";
import { toCsv } from "@/lib/csv";
import { formatBps, formatMoney } from "@/lib/money";
import type { Order, OrderLine } from "@/lib/orders/types";
import { ARRANGE_CONFLICT, applyArranged, arrangeLines } from "@/lib/orders/arrange-client";
import { sampleLines } from "@/lib/orders/sample-lines";
import {
  groupLines,
  groupOf,
  moveLine,
  optionRows,
  shiftLine,
  ungroupLines,
  type Arrangement,
} from "@/lib/orders/groups";
import { deepestDiscountBps, discountSummary, exceedsLimit } from "@/lib/orders/approval";
import { APPROVAL_LIMIT_TEXT, type PriceAdjust } from "@/lib/pricing/types";
import { useToasts } from "@/lib/q2c/toasts";
import { cn } from "@/lib/utils";
import { listOf } from "@/lib/pricing/list";
import { totalsOf } from "@/lib/orders/totals";

const ROW_H = 40;
const OVERSCAN = 8;
const HEADER_H = 36;
const OPT_LINE_H = 22;
const OPT_PAD = 14;

/** One thing drawn in the grid body: a group header, a line, or the options under a line. */
type Item =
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
const itemHeight = (it: Item) =>
  it.kind === "header" ? HEADER_H : it.kind === "opts" ? it.height : ROW_H;

type SortKey =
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
interface Col {
  id: string;
  label: string;
  width: number;
  align?: "right";
  sort?: SortKey;
  edit?: "qty" | "term" | "disc" | "uplift" | "billing";
  /** Optional columns can be hidden from the view menu. */
  optional?: boolean;
}
const ALL_COLS: Col[] = [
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
const DEFAULT_HIDDEN = ["category", "uplift", "ramp", "billing", "cost", "profit"];
const VIEW_KEY = "q2c:sheet:hidden-columns";

function loadHidden(): string[] {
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

const productOf = (l: OrderLine) => PRODUCTS.find((p) => p.id === l.productId);
const upliftPct = (l: OrderLine) => {
  const u = productOf(l)?.uplift;
  return u ? (l.adjust?.upliftAnnualBps ?? u.annualBps) / 100 : null;
};
const billingOf = (l: OrderLine) =>
  l.termMonths > 12 || l.adjust?.billing ? (l.adjust?.billing ?? "annual") : null;

const discPct = (l: OrderLine) => (l.adjust?.discountBps ?? 0) / 100;
/** What the Discount % cell shows: the flat discount, or the per-period discounts of a ramp. */
const discText = (l: OrderLine) => discountSummary(l);
const needsApproval = (l: OrderLine) => exceedsLimit(l);
const belowCost = (l: OrderLine) => l.pricing.netTotalMinor < l.pricing.costTotalMinor;

function sortValue(l: OrderLine, n: number, k: SortKey): number | string {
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

interface Row {
  line: OrderLine;
  n: number;
}

/** Parse pasted rows: SKU, quantity, term in months (comma, tab or semicolon). A header row is skipped. */
function parsePaste(text: string): {
  rows: Array<{ productId: string; qty: number; termMonths: number }>;
  errors: string[];
} {
  const bySku = new Map(PRODUCTS.map((p) => [p.sku.toLowerCase(), p]));
  const rows: Array<{ productId: string; qty: number; termMonths: number }> = [];
  const errors: string[] = [];
  text
    .split(/\r?\n/)
    .map((r) => r.trim())
    .filter(Boolean)
    .forEach((raw, i) => {
      const [sku = "", q = "", t = ""] = raw.split(/[,\t;]/).map((x) => x.trim());
      if (i === 0 && !/^\d+$/.test(q)) return;
      const p = bySku.get(sku.toLowerCase());
      if (!p) return void errors.push(`Row ${i + 1}: unknown SKU "${sku}"`);
      const qty = Number(q);
      if (!Number.isInteger(qty) || qty < 1)
        return void errors.push(`Row ${i + 1}: quantity must be a whole number`);
      const termMonths = p.billing === "annual" ? (t === "" ? p.defaultTermMonths : Number(t)) : 0;
      if (!Number.isInteger(termMonths))
        return void errors.push(`Row ${i + 1}: term must be whole months`);
      rows.push({ productId: p.id, qty, termMonths });
    });
  return { rows, errors };
}

export function PricingSheet({ orderId }: { orderId: string }) {
  const [order, setOrder] = useState<Order | null>(null);
  const [contracts, setContracts] = useState<ContractRef[]>([]);
  const [accountName, setAccountName] = useState("");
  const [customerType, setCustomerType] = useState<"new" | "existing">("existing");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState<"all" | "approval" | "cost">("all");
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "n", dir: "asc" });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [active, setActive] = useState({ r: 0, c: 3 });
  const [editing, setEditing] = useState<{ r: number; c: number; value: string } | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [bulkDiscount, setBulkDiscount] = useState("");
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [pasteErrors, setPasteErrors] = useState<string[]>([]);
  const [termsLine, setTermsLine] = useState<string | null>(null);
  const [hidden, setHidden] = useState<string[]>(loadHidden);
  const [viewOpen, setViewOpen] = useState(false);
  const [discOpen, setDiscOpen] = useState(false);
  const [rampOpen, setRampOpen] = useState(true);
  const [planner, setPlanner] = useState<"smart" | "target" | null>(null);
  const [discScope, setDiscScope] = useState("all");
  const [discPctText, setDiscPctText] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [openOpts, setOpenOpts] = useState<Set<string>>(new Set());
  const [groupOpen, setGroupOpen] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<{ id: string; place: "before" | "after" } | null>(null);
  const cols = useMemo(
    () => ALL_COLS.filter((c) => !hidden.includes(c.id) || !c.optional),
    [hidden],
  );
  const totalW = useMemo(() => cols.reduce((a, c) => a + c.width, 0), [cols]);
  const setHiddenPersist = (next: string[]) => {
    setHidden(next);
    try {
      window.localStorage.setItem(VIEW_KEY, JSON.stringify(next));
    } catch {
      /* the view still works for this visit */
    }
  };
  const scroller = useRef<HTMLDivElement>(null);
  const push = useToasts((s) => s.push);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [o, refs] = await Promise.all([
          apiFetch<Order>(`/api/v1/orders/${orderId}`),
          loadContractRefs(),
        ]);
        const a = await apiFetch<{ name: string; customerType: "new" | "existing" }>(
          `/api/v1/accounts/${o.accountId}`,
        );
        if (cancelled) return;
        setOrder(o);
        setContracts(refs);
        setAccountName(a.name);
        setCustomerType(a.customerType);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load order");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [orderId]);

  const locked = !order || !isOrderOpen(order, contracts);
  const cur = order?.currency ?? "USD";

  // Groups and drag to reorder only make sense in the order the lines were arranged in, unfiltered.
  const arranged = sort.key === "n" && sort.dir === "asc" && only === "all" && query.trim() === "";
  const canArrange = arranged && !locked;

  const rows: Row[] = useMemo(() => {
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
  }, [order, query, only, sort, arranged, collapsed]);

  /** Where everything sits. Lines are a fixed height; headers and option rows add their own. */
  const layout = useMemo(() => {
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
  }, [arranged, order, rows, collapsed, openOpts]);
  const hasGroups = useMemo(() => (order?.lines ?? []).some((l) => groupOf(l)), [order]);
  const groupNames = useMemo(
    () => [...new Set((order?.lines ?? []).flatMap((l) => groupOf(l) ?? []))],
    [order],
  );
  const optionLineIds = useMemo(
    () => (order?.lines ?? []).filter((l) => optionRows(l).length > 0).map((l) => l.id),
    [order],
  );

  const stats = useMemo(() => {
    const lines = order?.lines ?? [];
    const { list, net, marginBps } = totalsOf(lines);
    return {
      count: lines.length,
      list,
      net,
      margin: marginBps,
      approvals: lines.filter(needsApproval).length,
      below: lines.filter(belowCost).length,
    };
  }, [order]);
  const subtotals = useMemo(() => {
    const lines = order?.lines ?? [];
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
  }, [order]);
  const shownNet = useMemo(
    () => rows.reduce((a, r) => a + r.line.pricing.netTotalMinor, 0),
    [rows],
  );

  const merge = useCallback((rev: number, updated: OrderLine[]) => {
    setOrder((o) => {
      if (!o) return o;
      const by = new Map(updated.map((l) => [l.id, l]));
      return { ...o, rev, lines: o.lines.map((l) => by.get(l.id) ?? l) };
    });
  }, []);

  /** One arrangement at a time: each is computed from the order as shown and carries its rev. */
  const arranging = useRef(false);
  /**
   * Applies an order and group change on the server, then mirrors it here (nothing is repriced). If
   * the order changed elsewhere first, shows the latest order instead of undoing that change.
   */
  async function arrange(a: Arrangement): Promise<boolean> {
    if (!order || arranging.current) return false;
    arranging.current = true;
    setBusy(true);
    setError(null);
    try {
      const r = await arrangeLines(orderId, order.rev, a);
      if (r.ok) {
        setOrder((o) => (o ? applyArranged(o, r.arranged) : o));
        return true;
      }
      setOrder(r.latest);
      setError(ARRANGE_CONFLICT);
      return false;
    } catch (e) {
      setError(explain(e));
      return false;
    } finally {
      arranging.current = false;
      setBusy(false);
    }
  }

  async function dropOn(targetId: string, place: "before" | "after") {
    const id = dragId;
    setDragId(null);
    setDropAt(null);
    if (!id || id === targetId || !order || !canArrange) return;
    await arrange(moveLine(order.lines, id, targetId, place));
  }

  async function shiftSelected(dir: -1 | 1) {
    if (!order || selected.size !== 1) return;
    const [id] = [...selected];
    const a = shiftLine(order.lines, id!, dir);
    if (a) await arrange(a);
  }

  function toggleIn(set: Set<string>, key: string): Set<string> {
    const n = new Set(set);
    if (n.has(key)) n.delete(key);
    else n.add(key);
    return n;
  }

  async function groupSelected() {
    const name = groupName.trim();
    if (!order || !name || selected.size === 0) return;
    if (await arrange(groupLines(order.lines, selected, name))) {
      setGroupOpen(false);
      setCollapsed((c) => {
        const n = new Set(c);
        n.delete(name);
        return n;
      });
      push({ message: `Grouped ${selected.size} lines as ${name}.` });
    }
  }

  const explain = (e: unknown) => {
    if (e instanceof ApiClientError) {
      const errs = (e.body?.error.details as { errors?: Array<{ message: string }> } | undefined)
        ?.errors;
      if (errs?.length) return `${e.message} ${errs[0]!.message}`;
    }
    return e instanceof Error ? e.message : "Request failed";
  };

  const sendEdits = useCallback(
    async (
      edits: Array<{
        lineId: string;
        qty?: number;
        termMonths?: number;
        adjust?: PriceAdjust | null;
      }>,
    ) => {
      setBusy(true);
      setError(null);
      try {
        const r = await apiFetch<{ rev: number; updated: OrderLine[] }>(
          `/api/v1/orders/${orderId}/lines`,
          {
            method: "PATCH",
            body: { edits },
          },
        );
        merge(r.rev, r.updated);
        return true;
      } catch (e) {
        setError(explain(e));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [orderId, merge],
  );

  function withDiscount(l: OrderLine, pct: number): PriceAdjust | null {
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

  async function commit(r: number, c: number, raw: string) {
    const row = rows[r];
    const col = cols[c];
    setEditing(null);
    if (!row || !col?.edit || locked) return;
    if (col.edit === "billing") return void (await commitText(r, c, raw));
    const v = Number(raw.replace(/[%,\s]/g, ""));
    if (raw.trim() === "" || !Number.isFinite(v)) return void setError("Enter a number");
    const l = row.line;
    if (col.edit === "qty" && v !== l.qty) await sendEdits([{ lineId: l.id, qty: v }]);
    if (col.edit === "term" && v !== l.termMonths)
      await sendEdits([{ lineId: l.id, termMonths: v }]);
    if (col.edit === "uplift" && v !== upliftPct(l)) {
      const adjust: PriceAdjust = { ...(l.adjust ?? {}), upliftAnnualBps: Math.round(v * 100) };
      await sendEdits([{ lineId: l.id, adjust }]);
    }
    if (col.edit === "disc" && v !== discPct(l))
      await sendEdits([{ lineId: l.id, adjust: withDiscount(l, v) }]);
  }

  async function commitText(r: number, c: number, raw: string) {
    const l = rows[r]?.line;
    const col = cols[c];
    setEditing(null);
    if (!l || !col || locked) return;
    const adjust: PriceAdjust = { ...(l.adjust ?? {}) };
    if (col.edit === "billing") {
      const t = raw.trim().toLowerCase();
      if (!t || (!"annual".startsWith(t) && !"quarterly".startsWith(t)))
        return void setError("Billing is annual or quarterly");
      const next = "annual".startsWith(t) ? "annual" : "quarterly";
      if (next === (l.adjust?.billing ?? "annual")) return;
      if (next === "annual") delete adjust.billing;
      else adjust.billing = next;
    } else {
      return;
    }
    await sendEdits([{ lineId: l.id, adjust: Object.keys(adjust).length ? adjust : null }]);
  }

  const editable = (r: number, c: number) => {
    const col = cols[c];
    const l = rows[r]?.line;
    if (!col?.edit || !l || locked) return false;
    if (col.edit === "term") return l.termMonths > 0;
    if (col.edit === "uplift") return upliftPct(l) !== null;
    if (col.edit === "billing") return l.termMonths > 12;
    if (col.edit === "disc") return true;
    return true;
  };
  const cellValue = (l: OrderLine, c: Col) =>
    c.edit === "qty"
      ? String(l.qty)
      : c.edit === "term"
        ? String(l.termMonths)
        : c.edit === "uplift"
          ? String(upliftPct(l) ?? "")
          : c.edit === "billing"
            ? (billingOf(l) ?? "annual")
            : String(discPct(l) || "");

  function move(r: number, c: number) {
    const nr = Math.max(0, Math.min(rows.length - 1, r));
    const nc = Math.max(0, Math.min(cols.length - 1, c));
    setActive({ r: nr, c: nc });
    const el = scroller.current;
    if (el) {
      const top = layout.rowTop[nr] ?? nr * ROW_H;
      if (top < el.scrollTop) el.scrollTop = top;
      else if (top + ROW_H > el.scrollTop + el.clientHeight - ROW_H)
        el.scrollTop = top + ROW_H * 2 - el.clientHeight;
    }
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (editing || !rows.length) return;
    const { r, c } = active;
    const k = e.key;
    const here = rows[r]?.line;
    if (e.altKey && (k === "ArrowDown" || k === "ArrowUp")) {
      // Keyboard way to reorder: Alt+Arrow moves the line under the cursor one place.
      if (!canArrange || !here || !order) return;
      const a = shiftLine(order.lines, here.id, k === "ArrowDown" ? 1 : -1);
      if (!a) return;
      void arrange(a).then((ok) => ok && move(r + (k === "ArrowDown" ? 1 : -1), c));
    } else if (k === "g" && here && groupOf(here)) {
      setCollapsed((s) => toggleIn(s, groupOf(here)!));
    } else if ((k === "Enter" || k === "F2") && cols[c]?.id === "product" && here) {
      if (!optionRows(here).length) return;
      setOpenOpts((s) => toggleIn(s, here.id));
    } else if (k === "ArrowDown") move(r + 1, c);
    else if (k === "ArrowUp") move(r - 1, c);
    else if (k === "ArrowRight") move(r, c + 1);
    else if (k === "ArrowLeft") move(r, c - 1);
    else if (k === "PageDown") move(r + 10, c);
    else if (k === "PageUp") move(r - 10, c);
    else if (k === "Home") move(e.ctrlKey ? 0 : r, e.ctrlKey ? c : 0);
    else if (k === "End") move(e.ctrlKey ? rows.length - 1 : r, e.ctrlKey ? c : cols.length - 1);
    else if (k === "Enter" || k === "F2") {
      if (editable(r, c)) setEditing({ r, c, value: cellValue(rows[r]!.line, cols[c]!) });
      else if ((cols[c]!.id === "terms" || cols[c]!.id === "ramp") && !locked)
        setTermsLine(rows[r]!.line.id);
      else return;
    } else if (k === " " && cols[c]!.id === "sel") toggle(rows[r]!.line.id);
    else if (k === " ") toggle(rows[r]!.line.id);
    else return;
    e.preventDefault();
  }

  function toggle(id: string) {
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }
  const allShownSelected = rows.length > 0 && rows.every((r) => selected.has(r.line.id));

  async function applyBulkDiscount() {
    const v = Number(bulkDiscount);
    if (!Number.isFinite(v) || v < 0 || v > 40) return void setError("Discount must be 0 to 40");
    const lines = order!.lines.filter((l) => selected.has(l.id));
    if (await sendEdits(lines.map((l) => ({ lineId: l.id, adjust: withDiscount(l, v) })))) {
      push({ message: `Set a ${v}% discount on ${lines.length} lines.` });
    }
  }
  async function applyHeaderDiscount() {
    const v = Number(discPctText);
    if (!Number.isFinite(v) || v < 0 || v > 40) return void setError("Discount must be 0 to 40");
    const lines = order!.lines.filter((l) =>
      discScope === "all"
        ? true
        : discScope === "selected"
          ? selected.has(l.id)
          : (productOf(l)?.category ?? "Other") === discScope,
    );
    if (!lines.length) return void setError("No lines in that scope");
    const reason = discScope === "all" ? "Grand total discount" : "Subtotal discount";
    const edits = lines.map((l) => {
      const adj = withDiscount(l, v);
      return {
        lineId: l.id,
        adjust:
          adj && adj.discountBps
            ? { ...adj, discountReason: l.adjust?.discountReason ?? reason }
            : adj,
      };
    });
    if (!(await sendEdits(edits))) return;
    setDiscOpen(false);
    push({ message: `Set a ${v}% discount on ${lines.length} lines.` });
  }
  async function removeSelected() {
    const ids = [...selected];
    if (!ids.length || !window.confirm(`Remove ${ids.length} lines from this order?`)) return;
    setBusy(true);
    try {
      const r = await apiFetch<{ rev: number; removed: number }>(
        `/api/v1/orders/${orderId}/lines/remove`,
        {
          method: "POST",
          body: { lineIds: ids },
        },
      );
      setOrder((o) =>
        o ? { ...o, rev: r.rev, lines: o.lines.filter((l) => !selected.has(l.id)) } : o,
      );
      setSelected(new Set());
      push({ message: `Removed ${r.removed} lines.` });
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  }

  async function addLines(lines: Array<{ productId: string; qty: number; termMonths: number }>) {
    setBusy(true);
    setError(null);
    setPasteErrors([]);
    try {
      for (let i = 0; i < lines.length; i += 100) {
        const r = await apiFetch<{ rev: number; added: OrderLine[] }>(
          `/api/v1/orders/${orderId}/lines/batch`,
          {
            method: "POST",
            body: { lines: lines.slice(i, i + 100) },
          },
        );
        setOrder((o) => (o ? { ...o, rev: r.rev, lines: [...o.lines, ...r.added] } : o));
      }
      push({ message: `Added ${lines.length} lines.` });
      return true;
    } catch (e) {
      if (e instanceof ApiClientError) {
        const errs = (
          e.body?.error.details as { errors?: Array<{ row: number; message: string }> } | undefined
        )?.errors;
        if (errs) setPasteErrors(errs.map((x) => `Row ${x.row}: ${x.message}`));
      }
      setError(explain(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function importPaste() {
    const { rows: parsed, errors } = parsePaste(pasteText);
    if (errors.length || !parsed.length) {
      setPasteErrors(
        errors.length ? errors : ["Nothing to import. Use: SKU, quantity, term in months."],
      );
      return;
    }
    if (await addLines(parsed)) {
      setPasteOpen(false);
      setPasteText("");
    }
  }

  function exportCsv() {
    const csv = toCsv(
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
        listOf(l.pricing) / 100,
        l.adjust?.periodDiscountBps?.some((b) => b > 0) ? discText(l) : discPct(l),
        l.pricing.netTotalMinor / 100,
        l.pricing.marginBps === null ? "" : l.pricing.marginBps / 100,
      ]),
    );
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `${order!.number}-pricing.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  if (error && !order)
    return (
      <p role="alert" className="text-danger">
        {error}
      </p>
    );
  if (!order)
    return (
      <p role="status" className="text-muted-foreground">
        Loading pricing sheet…
      </p>
    );

  const activeLine = rows[active.r]?.line;
  const rampLine = activeLine && getProduct(activeLine.productId)?.ramp ? activeLine : null;
  const hasRamp = order.lines.some((l) => getProduct(l.productId)?.ramp);
  const winTop = scrollTop - OVERSCAN * ROW_H;
  const winBottom = scrollTop + 640 + OVERSCAN * ROW_H;
  const visible = layout.items
    .map((it, index) => ({ it, index }))
    .filter(({ it }) => it.top + itemHeight(it) >= winTop && it.top <= winBottom);
  const activeId = `ps-${active.r}-${active.c}`;

  return (
    <>
      <Breadcrumbs
        items={[
          { label: "Quote-to-Cash" },
          { label: "Orders", href: "/quote-to-cash/orders" },
          { label: order.number, href: `/quote-to-cash/orders/${order.id}` },
          { label: "Pricing sheet" },
        ]}
      />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Pricing sheet</h1>
          <p className="mt-1 hidden max-w-2xl text-sm text-muted-foreground sm:block">
            {order.number} for {accountName}, priced in {cur}. Edit quantity, term and discount in
            place. Every change is repriced on the server with the full trace.{" "}
            {locked ? "This order has a contract, so pricing is locked." : ""}
          </p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href={`/quote-to-cash/orders/${order.id}`}>Back to order</Link>
        </Button>
      </div>

      <SheetCart
        order={order}
        customerType={customerType}
        locked={locked}
        onAdded={(o, n) => {
          setOrder(o);
          push({ message: `Added ${n} line${n === 1 ? "" : "s"} from the cart.` });
        }}
      />

      <dl className="mt-3 grid grid-cols-3 gap-2 lg:grid-cols-6" data-testid="sheet-stats">
        {[
          ["Lines", String(stats.count)],
          ["List", formatMoney(stats.list, cur)],
          ["Net", formatMoney(stats.net, cur)],
          ["Margin", formatBps(stats.margin)],
          ["Needs approval", String(stats.approvals)],
          ["Below cost", String(stats.below)],
        ].map(([k, v]) => (
          <div key={k} className="rounded-xl bg-muted px-3 py-1.5">
            <dt className="text-xs text-muted-foreground">{k}</dt>
            <dd className="text-base font-semibold tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="sheet-search">
          Filter lines
        </label>
        <Input
          id="sheet-search"
          placeholder="Filter by product or SKU"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="w-64"
        />
        {(
          [
            ["all", "All"],
            ["approval", "Needs approval"],
            ["cost", "Below cost"],
          ] as const
        ).map(([v, label]) => (
          <Button
            key={v}
            size="sm"
            variant={only === v ? "default" : "outline"}
            aria-pressed={only === v}
            onClick={() => setOnly(v)}
          >
            {label}
          </Button>
        ))}
        <span className="ml-auto flex flex-wrap gap-2">
          {!locked ? (
            <>
              <Button size="sm" variant="ghost" onClick={() => setPasteOpen(true)}>
                <ClipboardPaste aria-hidden className="size-4" /> Paste rows
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy || order.lines.length + 100 > 300}
                onClick={() => void addLines(sampleLines(100, `${order.id}:${order.lines.length}`))}
              >
                <Sparkles aria-hidden className="size-4" /> Add 100 sample lines
              </Button>
              <Button
                size="sm"
                disabled={busy || order.lines.length === 0}
                onClick={() => setPlanner("smart")}
              >
                <Wand2 aria-hidden className="size-4" /> Smart Price
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || order.lines.length === 0}
                onClick={() => setPlanner("target")}
              >
                <Crosshair aria-hidden className="size-4" /> Target price
              </Button>
            </>
          ) : null}
          {hasRamp ? (
            <Button
              size="sm"
              variant="outline"
              aria-pressed={rampOpen}
              onClick={() => setRampOpen((v) => !v)}
            >
              <TrendingUp aria-hidden className="size-4" /> Ramp breakout
            </Button>
          ) : null}
          {optionLineIds.length ? (
            <Button
              size="sm"
              variant="ghost"
              data-testid="toggle-options"
              onClick={() =>
                setOpenOpts(
                  optionLineIds.every((id) => openOpts.has(id))
                    ? new Set()
                    : new Set(optionLineIds),
                )
              }
            >
              {optionLineIds.every((id) => openOpts.has(id)) ? (
                <ChevronsDownUp aria-hidden className="size-4" />
              ) : (
                <ChevronsUpDown aria-hidden className="size-4" />
              )}
              {optionLineIds.every((id) => openOpts.has(id)) ? "Hide options" : "Show options"}
            </Button>
          ) : null}
          {hasGroups && arranged ? (
            <Button
              size="sm"
              variant="ghost"
              data-testid="toggle-groups"
              onClick={() =>
                setCollapsed(
                  groupNames.every((g) => collapsed.has(g)) ? new Set() : new Set(groupNames),
                )
              }
            >
              {groupNames.every((g) => collapsed.has(g)) ? "Expand groups" : "Collapse groups"}
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" onClick={() => setViewOpen(true)}>
            <Columns3 aria-hidden className="size-4" /> Columns
          </Button>
          {!locked ? (
            <Button size="sm" variant="outline" onClick={() => setDiscOpen(true)}>
              <Percent aria-hidden className="size-4" /> Discounts
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" onClick={exportCsv} disabled={!rows.length}>
            <Download aria-hidden className="size-4" /> Export CSV
          </Button>
        </span>
      </div>

      {selected.size > 0 && !locked ? (
        <div
          className="glass mt-3 flex flex-wrap items-center gap-2 rounded-2xl border border-border px-4 py-2"
          role="region"
          aria-label="Bulk actions"
        >
          <strong className="text-sm">{selected.size} selected</strong>
          <label htmlFor="bulk-disc" className="text-sm text-muted-foreground">
            Discount %
          </label>
          <Input
            id="bulk-disc"
            inputMode="decimal"
            value={bulkDiscount}
            onChange={(e) => setBulkDiscount(e.target.value)}
            className="h-8 w-20"
          />
          <Button
            size="sm"
            disabled={busy || bulkDiscount.trim() === ""}
            onClick={() => void applyBulkDiscount()}
          >
            Apply to selected
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            data-testid="group-selected"
            onClick={() => {
              setGroupName("");
              setGroupOpen(true);
            }}
          >
            <FolderPlus aria-hidden className="size-4" /> Group
          </Button>
          {order.lines.some((l) => selected.has(l.id) && groupOf(l)) ? (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              data-testid="ungroup-selected"
              onClick={() => void arrange(ungroupLines(order.lines, selected))}
            >
              <FolderMinus aria-hidden className="size-4" /> Ungroup
            </Button>
          ) : null}
          {selected.size === 1 ? (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                blockedReason={canArrange ? undefined : "Clear the sort and filters to reorder"}
                onClick={() => void shiftSelected(-1)}
              >
                <ArrowUp aria-hidden className="size-4" /> Move up
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                blockedReason={canArrange ? undefined : "Clear the sort and filters to reorder"}
                onClick={() => void shiftSelected(1)}
              >
                <ArrowDown aria-hidden className="size-4" /> Move down
              </Button>
            </>
          ) : null}
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void removeSelected()}>
            <Trash2 aria-hidden className="size-4" /> Remove
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
            Clear
          </Button>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="mt-3 text-sm text-danger">
          {error}
        </p>
      ) : null}

      <p className="mt-3 text-xs text-muted-foreground">
        Arrow keys move, Enter or F2 edits (on Product it shows the options), Escape cancels, Space
        selects
        {canArrange
          ? ", drag the grip or press Alt+Up or Down to reorder, G folds a group"
          : ""}. {rows.length} of {order.lines.length} lines shown, net {formatMoney(shownNet, cur)}
        .{!arranged && hasGroups ? " Groups and reordering are off while sorted or filtered." : ""}
      </p>

      <div className="lg:flex lg:items-start lg:gap-3">
        <div className="min-w-0 flex-1">
          <div
            ref={scroller}
            onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
            onKeyDown={onKeyDown}
            role="grid"
            aria-label="Order lines"
            aria-rowcount={layout.items.length + 1}
            aria-colcount={cols.length}
            aria-activedescendant={rows.length ? activeId : undefined}
            tabIndex={0}
            data-testid="pricing-grid"
            className="relative mt-2 max-h-[max(20rem,calc(100dvh-21rem))] min-h-24 overflow-auto rounded-2xl border border-border bg-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
          >
            <div style={{ width: totalW, minWidth: "100%" }}>
              <div
                role="row"
                aria-rowindex={1}
                className="sticky top-0 z-10 flex border-b border-border bg-muted text-xs font-semibold"
                style={{ height: ROW_H }}
              >
                {cols.map((c, ci) => (
                  <div
                    key={c.id}
                    role="columnheader"
                    aria-colindex={ci + 1}
                    aria-sort={
                      c.sort && sort.key === c.sort
                        ? sort.dir === "asc"
                          ? "ascending"
                          : "descending"
                        : undefined
                    }
                    style={{ width: c.width }}
                    className={cn(
                      "flex shrink-0 items-center px-3",
                      c.align === "right" && "justify-end",
                    )}
                  >
                    {c.id === "sel" ? (
                      <input
                        type="checkbox"
                        aria-label="Select all shown lines"
                        checked={allShownSelected}
                        disabled={locked}
                        onChange={() =>
                          setSelected(
                            allShownSelected ? new Set() : new Set(rows.map((r) => r.line.id)),
                          )
                        }
                      />
                    ) : c.sort ? (
                      <button
                        type="button"
                        className="font-semibold hover:underline"
                        onClick={() =>
                          setSort((s) => ({
                            key: c.sort!,
                            dir: s.key === c.sort && s.dir === "asc" ? "desc" : "asc",
                          }))
                        }
                      >
                        {c.label}
                        {sort.key === c.sort ? (sort.dir === "asc" ? " ▲" : " ▼") : ""}
                      </button>
                    ) : (
                      c.label
                    )}
                  </div>
                ))}
              </div>
              <div style={{ height: layout.height, position: "relative" }}>
                {visible.map(({ it, index }) => {
                  if (it.kind === "header") {
                    const allIn = it.memberIds.every((id) => selected.has(id));
                    return (
                      <div
                        key={`h-${it.firstId}`}
                        role="row"
                        aria-rowindex={index + 2}
                        data-testid="group-header"
                        onDragOver={(e) => {
                          if (!dragId || !canArrange) return;
                          e.preventDefault();
                          setDropAt({ id: it.firstId, place: "before" });
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          void dropOn(it.firstId, "before");
                        }}
                        className={cn(
                          "absolute left-0 flex items-center border-b border-border bg-muted text-sm",
                          dropAt?.id === it.firstId &&
                            dropAt.place === "before" &&
                            "shadow-[inset_0_2px_0_var(--ring)]",
                        )}
                        style={{ top: it.top, height: HEADER_H, width: "100%" }}
                      >
                        <div
                          role="gridcell"
                          aria-colspan={cols.length}
                          className="flex min-w-0 items-center gap-3 px-3"
                        >
                          <input
                            type="checkbox"
                            tabIndex={-1}
                            aria-label={`Select every line in ${it.group}`}
                            checked={allIn}
                            disabled={locked}
                            onChange={() =>
                              setSelected((s) => {
                                const n = new Set(s);
                                for (const id of it.memberIds)
                                  if (allIn) n.delete(id);
                                  else n.add(id);
                                return n;
                              })
                            }
                          />
                          <button
                            type="button"
                            tabIndex={-1}
                            aria-expanded={!it.collapsed}
                            onClick={() => setCollapsed((s) => toggleIn(s, it.group))}
                            className="inline-flex min-w-0 items-center gap-1.5 font-semibold"
                          >
                            {it.collapsed ? (
                              <ChevronRight aria-hidden className="size-4 shrink-0" />
                            ) : (
                              <ChevronDown aria-hidden className="size-4 shrink-0" />
                            )}
                            <span className="truncate">{it.group}</span>
                          </button>
                          <span className="whitespace-nowrap text-muted-foreground tabular-nums">
                            {it.count} {it.count === 1 ? "line" : "lines"}, net{" "}
                            {formatMoney(it.net, cur)}
                          </span>
                        </div>
                      </div>
                    );
                  }
                  if (it.kind === "opts") {
                    const l = rows[it.r]!.line;
                    return (
                      <div
                        key={`o-${l.id}`}
                        role="row"
                        aria-rowindex={index + 2}
                        data-testid="line-options"
                        className="absolute left-0 flex border-b border-border bg-muted/40 text-sm"
                        style={{ top: it.top, height: it.height, width: "100%" }}
                      >
                        <div role="gridcell" aria-colspan={cols.length} className="px-3 py-1.5">
                          <dl className="grid grid-cols-[auto_1fr] gap-x-4 pl-20">
                            {optionRows(l).map((o) => (
                              <div key={o.attribute} className="contents">
                                <dt
                                  className="text-muted-foreground"
                                  style={{ height: OPT_LINE_H }}
                                >
                                  {o.attribute}
                                </dt>
                                <dd style={{ height: OPT_LINE_H }}>{o.values.join(", ")}</dd>
                              </div>
                            ))}
                          </dl>
                        </div>
                      </div>
                    );
                  }
                  const r = it.r;
                  const { line: l, n } = rows[r]!;
                  const isSel = selected.has(l.id);
                  const opts = optionRows(l);
                  return (
                    <div
                      key={l.id}
                      role="row"
                      aria-rowindex={index + 2}
                      aria-selected={isSel}
                      onDragOver={(e) => {
                        if (!dragId || !canArrange) return;
                        e.preventDefault();
                        const box = e.currentTarget.getBoundingClientRect();
                        const place = e.clientY < box.top + box.height / 2 ? "before" : "after";
                        setDropAt((s) =>
                          s?.id === l.id && s.place === place ? s : { id: l.id, place },
                        );
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        void dropOn(l.id, dropAt?.id === l.id ? dropAt.place : "after");
                      }}
                      className={cn(
                        "absolute left-0 flex border-b border-border text-sm",
                        isSel && "bg-muted",
                        dragId === l.id && "opacity-50",
                        dropAt?.id === l.id &&
                          dragId !== l.id &&
                          (dropAt.place === "before"
                            ? "shadow-[inset_0_2px_0_var(--ring)]"
                            : "shadow-[inset_0_-2px_0_var(--ring)]"),
                      )}
                      style={{ top: it.top, height: ROW_H, width: "100%" }}
                    >
                      {cols.map((c, ci) => {
                        const isActive = active.r === r && active.c === ci;
                        const isEditing = editing?.r === r && editing.c === ci;
                        let content: React.ReactNode = null;
                        if (c.id === "sel")
                          content = (
                            <input
                              type="checkbox"
                              tabIndex={-1}
                              aria-label={`Select line ${n}`}
                              checked={isSel}
                              disabled={locked}
                              onChange={() => toggle(l.id)}
                            />
                          );
                        else if (c.id === "n")
                          content = (
                            <span className="flex items-center gap-1">
                              {canArrange ? (
                                <span
                                  draggable
                                  data-testid="line-grip"
                                  aria-hidden="true"
                                  title="Drag to reorder"
                                  onDragStart={(e) => {
                                    e.dataTransfer.effectAllowed = "move";
                                    e.dataTransfer.setData("text/plain", l.id);
                                    setDragId(l.id);
                                  }}
                                  onDragEnd={() => {
                                    setDragId(null);
                                    setDropAt(null);
                                  }}
                                  className="cursor-grab text-muted-foreground"
                                >
                                  <GripVertical className="size-4" />
                                </span>
                              ) : null}
                              {n}
                            </span>
                          );
                        else if (c.id === "product")
                          content = (
                            <span className="flex min-w-0 items-center gap-1">
                              {opts.length ? (
                                <button
                                  type="button"
                                  tabIndex={-1}
                                  data-testid="line-options-toggle"
                                  aria-expanded={openOpts.has(l.id)}
                                  aria-label={`${openOpts.has(l.id) ? "Hide" : "Show"} options for line ${n}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setOpenOpts((s) => toggleIn(s, l.id));
                                  }}
                                  className="shrink-0 text-muted-foreground hover:text-foreground"
                                >
                                  {openOpts.has(l.id) ? (
                                    <ChevronDown aria-hidden className="size-4" />
                                  ) : (
                                    <ChevronRight aria-hidden className="size-4" />
                                  )}
                                </button>
                              ) : (
                                <span className="inline-block w-4 shrink-0" aria-hidden />
                              )}
                              <span className="truncate" title={`${l.productName} (${l.sku})`}>
                                {l.productName}{" "}
                                <span className="text-muted-foreground">{l.sku}</span>
                              </span>
                            </span>
                          );
                        else if (c.id === "list") content = formatMoney(listOf(l.pricing), cur);
                        else if (c.id === "net")
                          content = <strong>{formatMoney(l.pricing.netTotalMinor, cur)}</strong>;
                        else if (c.id === "margin") content = formatBps(l.pricing.marginBps);
                        else if (c.id === "flag")
                          content = (
                            <span className="flex gap-1">
                              {belowCost(l) ? (
                                <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-danger">
                                  Below cost
                                </span>
                              ) : null}
                              {needsApproval(l) ? (
                                <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-[var(--warning)]">
                                  Approval
                                </span>
                              ) : null}
                            </span>
                          );
                        else if (c.id === "terms")
                          content = locked ? null : (
                            <button
                              type="button"
                              tabIndex={-1}
                              className="text-link underline"
                              onClick={() => setTermsLine(l.id)}
                              aria-label={`Edit deal terms for line ${n}`}
                            >
                              Edit
                            </button>
                          );
                        else if (c.id === "category") content = productOf(l)?.category ?? "";
                        else if (c.id === "cost")
                          content = formatMoney(l.pricing.costTotalMinor, cur);
                        else if (c.id === "profit")
                          content = formatMoney(
                            l.pricing.netTotalMinor - l.pricing.costTotalMinor,
                            cur,
                          );
                        else if (c.id === "uplift") {
                          const u = upliftPct(l);
                          content = u === null ? "n/a" : `${u}%`;
                        } else if (c.id === "billing") {
                          const b = billingOf(l);
                          content = b ? (b === "annual" ? "Annual" : "Quarterly") : "Upfront";
                        } else if (c.id === "ramp") {
                          const per = l.pricing.periods;
                          content = per?.length ? (
                            locked ? (
                              `${per.length} periods`
                            ) : (
                              <button
                                type="button"
                                tabIndex={-1}
                                className="text-link underline"
                                onClick={() => setTermsLine(l.id)}
                                aria-label={`Edit ramp periods for line ${n}`}
                              >
                                {per.length} {l.adjust?.rampPeriod ?? "yearly"} periods
                              </button>
                            )
                          ) : (
                            "n/a"
                          );
                        } else if (c.edit === "qty") content = l.qty.toLocaleString();
                        else if (c.edit === "term")
                          content = l.termMonths ? l.termMonths : "One-time";
                        else if (c.edit === "disc") content = discText(l);
                        return (
                          <div
                            key={c.id}
                            id={`ps-${r}-${ci}`}
                            role="gridcell"
                            aria-colindex={ci + 1}
                            aria-selected={isActive}
                            onClick={() => setActive({ r, c: ci })}
                            onDoubleClick={() =>
                              editable(r, ci) && setEditing({ r, c: ci, value: cellValue(l, c) })
                            }
                            style={{ width: c.width }}
                            className={cn(
                              "flex shrink-0 items-center overflow-hidden px-3 tabular-nums",
                              c.align === "right" && "justify-end",
                              isActive &&
                                "outline outline-2 -outline-offset-2 outline-[var(--ring)]",
                            )}
                          >
                            {isEditing ? (
                              <input
                                autoFocus
                                aria-label={`${c.label}, line ${n}`}
                                inputMode={c.edit === "billing" ? "text" : "decimal"}
                                value={editing.value}
                                onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                                onBlur={() => editing && void commit(r, ci, editing.value)}
                                onKeyDown={(e) => {
                                  e.stopPropagation();
                                  if (e.key === "Escape") {
                                    setEditing(null);
                                    scroller.current?.focus();
                                  } else if (e.key === "Enter") {
                                    e.preventDefault();
                                    void commit(r, ci, editing.value);
                                    scroller.current?.focus();
                                    move(r + 1, ci);
                                  } else if (e.key === "Tab") {
                                    e.preventDefault();
                                    void commit(r, ci, editing.value);
                                    scroller.current?.focus();
                                    move(r, ci + 1);
                                  }
                                }}
                                className="h-8 w-full rounded border border-[var(--ring)] bg-card px-2 text-right text-sm"
                              />
                            ) : (
                              content
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {rampLine && rampOpen ? (
          <div className="mt-2 lg:w-96 lg:shrink-0">
            <RampPanel
              key={`${rampLine.id}:${order.rev}`}
              order={order}
              line={rampLine}
              locked={locked}
              busy={busy}
              onApply={(adjust) => sendEdits([{ lineId: rampLine.id, adjust }])}
            />
          </div>
        ) : null}
      </div>
      {rows.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">
          {order.lines.length === 0
            ? "No lines yet. Paste rows or add sample lines above, or add products from the catalog."
            : "No lines match this filter."}
        </p>
      ) : null}

      {planner ? (
        <PricePlanner
          order={order}
          mode={planner}
          open
          busy={busy}
          onClose={() => setPlanner(null)}
          onApply={async (edits, note) => {
            const ok = await sendEdits(edits);
            if (ok) push({ message: `${note} ${edits.length} lines repriced.` });
            return ok;
          }}
        />
      ) : null}

      <Dialog open={groupOpen} onClose={() => setGroupOpen(false)} title="Group lines">
        <p className="text-sm text-muted-foreground">
          Name a group for the {selected.size} selected {selected.size === 1 ? "line" : "lines"}.
          They move together and can be folded under one header. Reusing a name adds them to that
          group.
        </p>
        <label htmlFor="group-name" className="text-sm font-medium">
          Group name
        </label>
        <Input
          id="group-name"
          data-testid="group-name"
          value={groupName}
          maxLength={40}
          list="group-names"
          onChange={(e) => setGroupName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void groupSelected();
            }
          }}
        />
        <datalist id="group-names">
          {groupNames.map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setGroupOpen(false)}>
            Cancel
          </Button>
          <Button disabled={busy || groupName.trim() === ""} onClick={() => void groupSelected()}>
            Group
          </Button>
        </div>
      </Dialog>

      <Dialog open={viewOpen} onClose={() => setViewOpen(false)} title="Columns">
        <p className="text-sm text-muted-foreground">
          Choose what the sheet shows. Your view is saved in this browser.
        </p>
        <ul className="grid gap-2 sm:grid-cols-2">
          {ALL_COLS.filter((c) => c.optional).map((c) => (
            <li key={c.id}>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={!hidden.includes(c.id)}
                  onChange={(e) =>
                    setHiddenPersist(
                      e.target.checked ? hidden.filter((h) => h !== c.id) : [...hidden, c.id],
                    )
                  }
                />
                {c.label}
              </label>
            </li>
          ))}
        </ul>
        <div className="flex justify-between gap-2">
          <Button variant="outline" onClick={() => setHiddenPersist(DEFAULT_HIDDEN)}>
            Reset view
          </Button>
          <Button onClick={() => setViewOpen(false)}>Done</Button>
        </div>
      </Dialog>

      <Dialog open={discOpen} onClose={() => setDiscOpen(false)} title="Header discounts">
        <p className="text-sm text-muted-foreground">
          Set one negotiated discount on a whole subtotal or on the grand total. It is written to
          each line in scope (replacing its current discount) and repriced on the server. Above{" "}
          {APPROVAL_LIMIT_TEXT} needs approval.
        </p>
        <table className="w-full text-sm">
          <caption className="sr-only">Subtotals by category</caption>
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th scope="col" className="py-1">
                Scope
              </th>
              <th scope="col" className="py-1 text-right">
                Lines
              </th>
              <th scope="col" className="py-1 text-right">
                List
              </th>
              <th scope="col" className="py-1 text-right">
                Net
              </th>
              <th scope="col" className="py-1 text-right">
                Margin
              </th>
            </tr>
          </thead>
          <tbody>
            {subtotals.map((g) => (
              <tr key={g.key} className="border-t border-border">
                <th scope="row" className="py-1 text-left font-medium">
                  {g.label}
                </th>
                <td className="py-1 text-right tabular-nums">{g.count}</td>
                <td className="py-1 text-right tabular-nums">{formatMoney(g.list, cur)}</td>
                <td className="py-1 text-right tabular-nums">{formatMoney(g.net, cur)}</td>
                <td className="py-1 text-right tabular-nums">{formatBps(g.margin)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
          <div>
            <label htmlFor="hd-scope" className="text-sm font-medium">
              Apply to
            </label>
            <select
              id="hd-scope"
              value={discScope}
              onChange={(e) => setDiscScope(e.target.value)}
              className="mt-1 h-9 w-full rounded-lg border border-border bg-card px-2 text-sm"
            >
              <option value="all">Grand total (all lines)</option>
              {subtotals
                .filter((g) => g.key !== "all")
                .map((g) => (
                  <option key={g.key} value={g.key}>
                    {g.label} subtotal
                  </option>
                ))}
              {selected.size ? (
                <option value="selected">{selected.size} selected lines</option>
              ) : null}
            </select>
          </div>
          <div>
            <label htmlFor="hd-pct" className="text-sm font-medium">
              Discount %
            </label>
            <Input
              id="hd-pct"
              inputMode="decimal"
              value={discPctText}
              onChange={(e) => setDiscPctText(e.target.value)}
              className="mt-1"
            />
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setDiscOpen(false)}>
            Cancel
          </Button>
          <Button
            disabled={busy || discPctText.trim() === ""}
            onClick={() => void applyHeaderDiscount()}
          >
            Apply discount
          </Button>
        </div>
      </Dialog>

      <Dialog open={pasteOpen} onClose={() => setPasteOpen(false)} title="Paste rows">
        <p className="text-sm text-muted-foreground">
          One line per row: SKU, quantity, term in months (omit for one-time products). Copy from a
          spreadsheet or type it. Up to 300 lines per order. Nothing is added unless every row is
          valid.
        </p>
        <label htmlFor="paste-rows" className="sr-only">
          Rows to import
        </label>
        <textarea
          id="paste-rows"
          rows={8}
          value={pasteText}
          onChange={(e) => setPasteText(e.target.value)}
          placeholder={"PC-ANL, 120, 12\nHW-GW, 4"}
          className="w-full rounded-lg border border-border bg-card p-3 font-mono text-sm"
        />
        {pasteErrors.length ? (
          <ul role="alert" className="max-h-32 overflow-auto text-sm text-danger">
            {pasteErrors.slice(0, 20).map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setPasteOpen(false)}>
            Cancel
          </Button>
          <Button disabled={busy || !pasteText.trim()} onClick={() => void importPaste()}>
            Import rows
          </Button>
        </div>
      </Dialog>

      {termsLine && order.lines.some((l) => l.id === termsLine) ? (
        <LinePricingDialog
          key={termsLine}
          order={order}
          line={order.lines.find((l) => l.id === termsLine)!}
          open
          onClose={() => setTermsLine(null)}
          onSaved={setOrder}
        />
      ) : null}
    </>
  );
}
