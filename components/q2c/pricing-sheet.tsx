"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardPaste,
  Columns3,
  Crosshair,
  Download,
  Percent,
  Sparkles,
  TrendingUp,
  Wand2,
} from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { SheetCart } from "@/components/q2c/cart/cart-panel";
import { RampPanel } from "@/components/q2c/ramp-panel";
import { PricePlanner } from "@/components/q2c/price-planner";
import { LinePricingDialog } from "@/components/q2c/line-pricing-dialog";
import { Button } from "@/components/ui/button";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import { isFinalized } from "@/lib/orders/finalize";
import { isOrderOpen } from "@/lib/orders/lock";
import { loadContractRefs, type ContractRef } from "@/components/q2c/order-contracts";
import { getProduct } from "@/lib/catalog";
import { formatMoney } from "@/lib/money";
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
import type { PriceAdjust } from "@/lib/pricing/types";
import { useToasts } from "@/lib/q2c/toasts";
import { cn } from "@/lib/utils";
import {
  ALL_COLS,
  OVERSCAN,
  ROW_H,
  cellValue,
  canEdit,
  discPct,
  itemHeight,
  loadHidden,
  productOf,
  saveHidden,
  toggleIn,
  upliftPct,
  withDiscount,
  type Row,
} from "@/components/q2c/sheet/columns";
import {
  isArranged,
  sheetCsv,
  sheetLayout,
  sheetRows,
  sheetStats,
  sheetSubtotals,
  type Only,
  type Sort,
} from "@/components/q2c/sheet/layout";
import { parsePaste, type PasteRow } from "@/components/q2c/sheet/paste";
import {
  ColumnsDialog,
  GroupDialog,
  HeaderDiscountDialog,
  PasteRowsDialog,
} from "@/components/q2c/sheet/sheet-dialogs";
import { CellContent, GroupHeaderRow, OptionsRow } from "@/components/q2c/sheet/sheet-rows";
import { BulkBar, FilterBar, SheetStats } from "@/components/q2c/sheet/sheet-toolbar";

export function PricingSheet({ orderId }: { orderId: string }) {
  const [order, setOrder] = useState<Order | null>(null);
  const [contracts, setContracts] = useState<ContractRef[]>([]);
  const [accountName, setAccountName] = useState("");
  const [customerType, setCustomerType] = useState<"new" | "existing">("existing");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState<Only>("all");
  const [sort, setSort] = useState<Sort>({ key: "n", dir: "asc" });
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
    saveHidden(next);
  };
  const scroller = useRef<HTMLDivElement>(null);
  const push = useToasts((s) => s.push);
  const router = useRouter();
  const [finalizing, setFinalizing] = useState(false);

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

  const arranged = isArranged(sort, only, query);
  const canArrange = arranged && !locked;

  const rows: Row[] = useMemo(
    () => sheetRows(order, query, only, sort, arranged, collapsed),
    [order, query, only, sort, arranged, collapsed],
  );
  const layout = useMemo(
    () => sheetLayout(order, rows, arranged, collapsed, openOpts),
    [arranged, order, rows, collapsed, openOpts],
  );
  const hasGroups = useMemo(() => (order?.lines ?? []).some((l) => groupOf(l)), [order]);
  const groupNames = useMemo(
    () => [...new Set((order?.lines ?? []).flatMap((l) => groupOf(l) ?? []))],
    [order],
  );
  const optionLineIds = useMemo(
    () => (order?.lines ?? []).filter((l) => optionRows(l).length > 0).map((l) => l.id),
    [order],
  );

  const stats = useMemo(() => sheetStats(order?.lines ?? []), [order]);
  const subtotals = useMemo(() => sheetSubtotals(order?.lines ?? []), [order]);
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

  const editable = (r: number, c: number) => canEdit(cols[c], rows[r]?.line, locked);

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

  async function addLines(lines: PasteRow[]) {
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
    const csv = sheetCsv(rows, cur);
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
        Loading the cart…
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
  const finalized = isFinalized(order);

  /** Done pricing: finalize, and go to the order record, where documents are made. */
  async function finalize() {
    if (!order) return;
    setFinalizing(true);
    setError(null);
    try {
      await apiFetch<Order>(`/api/v1/orders/${order.id}/finalize`, {
        method: "POST",
        body: { rev: order.rev },
      });
      push({ message: `${order.number} is finalized. Generate the proposal or contract.` });
      router.push(`/quote-to-cash/orders/${order.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not finalize the order");
      setFinalizing(false);
    }
  }

  return (
    <>
      <Breadcrumbs
        items={[
          { label: "Quote-to-Cash" },
          { label: "Orders", href: "/quote-to-cash/orders" },
          { label: order.number, href: `/quote-to-cash/orders/${order.id}` },
          { label: "Cart" },
        ]}
      />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Cart</h1>
          <p className="mt-1 hidden max-w-2xl text-sm text-muted-foreground sm:block">
            {order.number} for {accountName}, priced in {cur}. Price and adjust every line here:
            quantity, term and discount, edited in place and repriced on the server with the full
            trace. When the deal is right, finalize it to the order to generate the proposal or
            contract. {locked ? "This order has a contract, so pricing is locked." : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href={`/quote-to-cash/catalog?order=${order.id}`}>Add products</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href={`/quote-to-cash/orders/${order.id}`}>Back to order</Link>
          </Button>
          {locked ? null : finalized ? (
            <span
              className="inline-flex h-8 items-center rounded-full bg-success/15 px-3 text-sm font-medium text-success"
              data-testid="cart-finalized"
            >
              Finalized
            </span>
          ) : (
            <Button
              size="sm"
              onClick={() => void finalize()}
              disabled={finalizing || busy || order.lines.length === 0}
              data-testid="cart-finalize"
            >
              {finalizing ? "Finalizing…" : "Finalize order"}
            </Button>
          )}
        </div>
      </div>

      <SheetCart
        order={order}
        customerType={customerType}
        locked={locked}
        onAdded={(o, n) => {
          setOrder(o);
          push({ message: `Added ${n} line${n === 1 ? "" : "s"} from the catalog to the cart.` });
        }}
      />

      <SheetStats stats={stats} currency={cur} />

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <FilterBar query={query} onQuery={setQuery} only={only} onOnly={setOnly} />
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
        <BulkBar
          count={selected.size}
          busy={busy}
          discount={bulkDiscount}
          onDiscount={setBulkDiscount}
          onApplyDiscount={() => void applyBulkDiscount()}
          onGroup={() => {
            setGroupName("");
            setGroupOpen(true);
          }}
          canUngroup={order.lines.some((l) => selected.has(l.id) && groupOf(l))}
          onUngroup={() => void arrange(ungroupLines(order.lines, selected))}
          canArrange={canArrange}
          onShift={(dir) => void shiftSelected(dir)}
          onRemove={() => void removeSelected()}
          onClear={() => setSelected(new Set())}
        />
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
                      <GroupHeaderRow
                        key={`h-${it.firstId}`}
                        it={it}
                        index={index}
                        colCount={cols.length}
                        currency={cur}
                        locked={locked}
                        allIn={allIn}
                        dropBefore={dropAt?.id === it.firstId && dropAt.place === "before"}
                        onDragOver={(e) => {
                          if (!dragId || !canArrange) return;
                          e.preventDefault();
                          setDropAt({ id: it.firstId, place: "before" });
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          void dropOn(it.firstId, "before");
                        }}
                        onSelectAll={() =>
                          setSelected((s) => {
                            const n = new Set(s);
                            for (const id of it.memberIds)
                              if (allIn) n.delete(id);
                              else n.add(id);
                            return n;
                          })
                        }
                        onToggleFold={() => setCollapsed((s) => toggleIn(s, it.group))}
                      />
                    );
                  }
                  if (it.kind === "opts") {
                    const l = rows[it.r]!.line;
                    return (
                      <OptionsRow
                        key={`o-${l.id}`}
                        it={it}
                        index={index}
                        colCount={cols.length}
                        line={l}
                      />
                    );
                  }
                  const r = it.r;
                  const { line: l, n } = rows[r]!;
                  const isSel = selected.has(l.id);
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
                              <CellContent
                                col={c}
                                line={l}
                                n={n}
                                currency={cur}
                                locked={locked}
                                selected={isSel}
                                canArrange={canArrange}
                                optsOpen={openOpts.has(l.id)}
                                onToggleSelect={() => toggle(l.id)}
                                onDragStart={() => setDragId(l.id)}
                                onDragEnd={() => {
                                  setDragId(null);
                                  setDropAt(null);
                                }}
                                onToggleOpts={() => setOpenOpts((s) => toggleIn(s, l.id))}
                                onEditTerms={() => setTermsLine(l.id)}
                              />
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

      <GroupDialog
        open={groupOpen}
        onClose={() => setGroupOpen(false)}
        count={selected.size}
        name={groupName}
        onName={setGroupName}
        names={groupNames}
        busy={busy}
        onSubmit={() => void groupSelected()}
      />

      <ColumnsDialog
        open={viewOpen}
        onClose={() => setViewOpen(false)}
        hidden={hidden}
        onHidden={setHiddenPersist}
      />

      <HeaderDiscountDialog
        open={discOpen}
        onClose={() => setDiscOpen(false)}
        subtotals={subtotals}
        currency={cur}
        scope={discScope}
        onScope={setDiscScope}
        pct={discPctText}
        onPct={setDiscPctText}
        selectedCount={selected.size}
        busy={busy}
        onApply={() => void applyHeaderDiscount()}
      />

      <PasteRowsDialog
        open={pasteOpen}
        onClose={() => setPasteOpen(false)}
        text={pasteText}
        onText={setPasteText}
        errors={pasteErrors}
        busy={busy}
        onImport={() => void importPaste()}
      />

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
