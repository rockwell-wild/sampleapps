"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ClipboardPaste, Download, Sparkles, Trash2 } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { LinePricingDialog } from "@/components/q2c/line-pricing-dialog";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/field";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import { PRODUCTS } from "@/lib/catalog";
import { toCsv } from "@/lib/csv";
import { formatBps, formatMoney } from "@/lib/money";
import type { Order, OrderLine } from "@/lib/orders/types";
import { sampleLines } from "@/lib/orders/sample-lines";
import { APPROVAL_DISCOUNT_BPS, type PriceAdjust } from "@/lib/pricing/types";
import { useToasts } from "@/lib/q2c/toasts";
import { cn } from "@/lib/utils";

const ROW_H = 40;
const OVERSCAN = 8;

type SortKey = "n" | "product" | "qty" | "term" | "list" | "disc" | "net" | "margin";
interface Col {
  id: string;
  label: string;
  width: number;
  align?: "right";
  sort?: SortKey;
  edit?: "qty" | "term" | "disc";
}
const COLS: Col[] = [
  { id: "sel", label: "Select", width: 44 },
  { id: "n", label: "#", width: 56, sort: "n", align: "right" },
  { id: "product", label: "Product", width: 250, sort: "product" },
  { id: "qty", label: "Qty", width: 96, sort: "qty", align: "right", edit: "qty" },
  { id: "term", label: "Term (months)", width: 120, sort: "term", align: "right", edit: "term" },
  { id: "list", label: "List", width: 130, sort: "list", align: "right" },
  { id: "disc", label: "Discount %", width: 110, sort: "disc", align: "right", edit: "disc" },
  { id: "net", label: "Net", width: 140, sort: "net", align: "right" },
  { id: "margin", label: "Margin", width: 90, sort: "margin", align: "right" },
  { id: "flag", label: "Flags", width: 150 },
  { id: "terms", label: "Terms", width: 90 },
];
const TOTAL_W = COLS.reduce((a, c) => a + c.width, 0);

const discPct = (l: OrderLine) => (l.adjust?.discountBps ?? 0) / 100;
const needsApproval = (l: OrderLine) => (l.adjust?.discountBps ?? 0) > APPROVAL_DISCOUNT_BPS;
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
      return l.pricing.grossListMinor;
    case "disc":
      return l.adjust?.discountBps ?? 0;
    case "net":
      return l.pricing.netTotalMinor;
    case "margin":
      return l.pricing.marginBps ?? -1e9;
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
  const [accountName, setAccountName] = useState("");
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
  const scroller = useRef<HTMLDivElement>(null);
  const push = useToasts((s) => s.push);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const o = await apiFetch<Order>(`/api/v1/orders/${orderId}`);
        const a = await apiFetch<{ name: string }>(`/api/v1/accounts/${o.accountId}`);
        if (cancelled) return;
        setOrder(o);
        setAccountName(a.name);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load order");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [orderId]);

  const locked = !order || order.status !== "draft" || Boolean(order.contractId);
  const cur = order?.currency ?? "USD";

  const rows: Row[] = useMemo(() => {
    if (!order) return [];
    const q = query.trim().toLowerCase();
    const list = order.lines
      .map((line, i) => ({ line, n: i + 1 }))
      .filter(
        ({ line }) =>
          (!q || `${line.productName} ${line.sku}`.toLowerCase().includes(q)) &&
          (only === "all" || (only === "approval" ? needsApproval(line) : belowCost(line))),
      );
    const dir = sort.dir === "asc" ? 1 : -1;
    return list.sort((a, b) => {
      const x = sortValue(a.line, a.n, sort.key);
      const y = sortValue(b.line, b.n, sort.key);
      return (x < y ? -1 : x > y ? 1 : 0) * dir || a.n - b.n;
    });
  }, [order, query, only, sort]);

  const stats = useMemo(() => {
    const lines = order?.lines ?? [];
    const net = lines.reduce((a, l) => a + l.pricing.netTotalMinor, 0);
    const cost = lines.reduce((a, l) => a + l.pricing.costTotalMinor, 0);
    return {
      count: lines.length,
      list: lines.reduce((a, l) => a + l.pricing.grossListMinor, 0),
      net,
      margin: net > 0 ? Math.round(((net - cost) / net) * 10_000) : null,
      approvals: lines.filter(needsApproval).length,
      below: lines.filter(belowCost).length,
    };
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
    const col = COLS[c];
    setEditing(null);
    if (!row || !col?.edit || locked) return;
    const v = Number(raw.replace(/[%,\s]/g, ""));
    if (raw.trim() === "" || !Number.isFinite(v)) return void setError("Enter a number");
    const l = row.line;
    if (col.edit === "qty" && v !== l.qty) await sendEdits([{ lineId: l.id, qty: v }]);
    if (col.edit === "term" && v !== l.termMonths)
      await sendEdits([{ lineId: l.id, termMonths: v }]);
    if (col.edit === "disc" && v !== discPct(l))
      await sendEdits([{ lineId: l.id, adjust: withDiscount(l, v) }]);
  }

  const editable = (r: number, c: number) => {
    const col = COLS[c];
    const l = rows[r]?.line;
    if (!col?.edit || !l || locked) return false;
    if (col.edit === "term") return l.termMonths > 0;
    if (col.edit === "disc") return true;
    return true;
  };
  const cellValue = (l: OrderLine, c: Col) =>
    c.edit === "qty"
      ? String(l.qty)
      : c.edit === "term"
        ? String(l.termMonths)
        : String(discPct(l) || "");

  function move(r: number, c: number) {
    const nr = Math.max(0, Math.min(rows.length - 1, r));
    const nc = Math.max(0, Math.min(COLS.length - 1, c));
    setActive({ r: nr, c: nc });
    const el = scroller.current;
    if (el) {
      const top = nr * ROW_H;
      if (top < el.scrollTop) el.scrollTop = top;
      else if (top + ROW_H > el.scrollTop + el.clientHeight - ROW_H)
        el.scrollTop = top + ROW_H * 2 - el.clientHeight;
    }
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (editing || !rows.length) return;
    const { r, c } = active;
    const k = e.key;
    if (k === "ArrowDown") move(r + 1, c);
    else if (k === "ArrowUp") move(r - 1, c);
    else if (k === "ArrowRight") move(r, c + 1);
    else if (k === "ArrowLeft") move(r, c - 1);
    else if (k === "PageDown") move(r + 10, c);
    else if (k === "PageUp") move(r - 10, c);
    else if (k === "Home") move(e.ctrlKey ? 0 : r, e.ctrlKey ? c : 0);
    else if (k === "End") move(e.ctrlKey ? rows.length - 1 : r, e.ctrlKey ? c : COLS.length - 1);
    else if (k === "Enter" || k === "F2") {
      if (editable(r, c)) setEditing({ r, c, value: cellValue(rows[r]!.line, COLS[c]!) });
      else if (COLS[c]!.id === "terms" && !locked) setTermsLine(rows[r]!.line.id);
      else return;
    } else if (k === " " && COLS[c]!.id === "sel") toggle(rows[r]!.line.id);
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
        l.pricing.grossListMinor / 100,
        discPct(l),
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

  const first = Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN);
  const last = Math.min(rows.length, Math.ceil((scrollTop + 640) / ROW_H) + OVERSCAN);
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
          <h1 className="text-2xl font-bold">Pricing sheet</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            {order.number} for {accountName}, priced in {cur}. Edit quantity, term and discount in
            place. Every change is repriced on the server with the full trace.{" "}
            {locked ? "This order has a contract, so pricing is locked." : ""}
          </p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href={`/quote-to-cash/orders/${order.id}`}>Back to order</Link>
        </Button>
      </div>

      <dl
        className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6"
        data-testid="sheet-stats"
      >
        {[
          ["Lines", String(stats.count)],
          ["List", formatMoney(stats.list, cur)],
          ["Net", formatMoney(stats.net, cur)],
          ["Margin", formatBps(stats.margin)],
          ["Needs approval", String(stats.approvals)],
          ["Below cost", String(stats.below)],
        ].map(([k, v]) => (
          <div key={k} className="rounded-2xl bg-muted px-4 py-3">
            <dt className="text-xs text-muted-foreground">{k}</dt>
            <dd className="text-lg font-semibold tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-5 flex flex-wrap items-center gap-2">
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
              <Button size="sm" variant="outline" onClick={() => setPasteOpen(true)}>
                <ClipboardPaste aria-hidden className="size-4" /> Paste rows
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || order.lines.length + 100 > 300}
                onClick={() => void addLines(sampleLines(100, `${order.id}:${order.lines.length}`))}
              >
                <Sparkles aria-hidden className="size-4" /> Add 100 sample lines
              </Button>
            </>
          ) : null}
          <Button size="sm" variant="outline" onClick={exportCsv} disabled={!rows.length}>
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
        Arrow keys move, Enter or F2 edits, Escape cancels, Space selects. {rows.length} of{" "}
        {order.lines.length} lines shown, net {formatMoney(shownNet, cur)}.
      </p>

      <div
        ref={scroller}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        onKeyDown={onKeyDown}
        role="grid"
        aria-label="Order lines"
        aria-rowcount={rows.length + 1}
        aria-colcount={COLS.length}
        aria-activedescendant={rows.length ? activeId : undefined}
        tabIndex={0}
        data-testid="pricing-grid"
        className="relative mt-2 h-[min(70vh,40rem)] overflow-auto rounded-2xl border border-border bg-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
      >
        <div style={{ width: TOTAL_W, minWidth: "100%" }}>
          <div
            role="row"
            aria-rowindex={1}
            className="sticky top-0 z-10 flex border-b border-border bg-muted text-xs font-semibold"
            style={{ height: ROW_H }}
          >
            {COLS.map((c, ci) => (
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
          <div style={{ height: rows.length * ROW_H, position: "relative" }}>
            {rows.slice(first, last).map(({ line: l, n }, k) => {
              const r = first + k;
              const isSel = selected.has(l.id);
              return (
                <div
                  key={l.id}
                  role="row"
                  aria-rowindex={r + 2}
                  aria-selected={isSel}
                  className={cn(
                    "absolute left-0 flex border-b border-border text-sm",
                    isSel && "bg-muted",
                  )}
                  style={{ top: r * ROW_H, height: ROW_H, width: "100%" }}
                >
                  {COLS.map((c, ci) => {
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
                    else if (c.id === "n") content = n;
                    else if (c.id === "product")
                      content = (
                        <span className="truncate" title={`${l.productName} (${l.sku})`}>
                          {l.productName} <span className="text-muted-foreground">{l.sku}</span>
                        </span>
                      );
                    else if (c.id === "list") content = formatMoney(l.pricing.grossListMinor, cur);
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
                    else if (c.edit === "qty") content = l.qty.toLocaleString();
                    else if (c.edit === "term") content = l.termMonths ? l.termMonths : "One-time";
                    else if (c.edit === "disc") content = discPct(l) ? `${discPct(l)}%` : "";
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
                          isActive && "outline outline-2 -outline-offset-2 outline-[var(--ring)]",
                        )}
                      >
                        {isEditing ? (
                          <input
                            autoFocus
                            aria-label={`${c.label}, line ${n}`}
                            inputMode="decimal"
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
      {rows.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">
          {order.lines.length === 0
            ? "No lines yet. Paste rows or add sample lines above, or add products from the catalog."
            : "No lines match this filter."}
        </p>
      ) : null}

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
