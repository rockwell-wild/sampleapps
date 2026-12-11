"use client";

import { StatusChip } from "@/components/ui/status-chip";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Eye,
  GripVertical,
  FileText,
  Plus,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { KeyFigures, RecordHeader, RecordLayout } from "@/components/q2c/record-layout";
import { HistoryPanel } from "@/components/q2c/history-panel";
import { SyncPanel } from "@/components/q2c/sync-panel";
import { DealHealth } from "@/components/q2c/deal-health";
import { ApprovalCard } from "@/components/q2c/approval-card";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { ActivityPanel } from "@/components/q2c/activity-panel";
import { ObligationsPanel } from "@/components/q2c/obligations-panel";
import { RelatedRecords } from "@/components/q2c/related-records";
import dynamic from "next/dynamic";
import { ScheduleTable, TraceTable } from "@/components/q2c/trace-table";
import { LinePricingDialog } from "@/components/q2c/line-pricing-dialog";
import { userName } from "@/lib/access/model";
import { OwnerControl } from "@/components/q2c/access/owner-control";
import { DeleteRecord } from "@/components/q2c/delete-record";
import { SelectBox } from "@/components/ui/select-box";
import { Badge } from "@/components/ui/badge";
import { TermsPicker } from "@/components/q2c/contract/terms-picker";
import { Button } from "@/components/ui/button";
import type { Account } from "@/lib/accounts/schema";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import { isOrderOpen } from "@/lib/orders/lock";
import { loadContractRefs, type ContractRef } from "@/components/q2c/order-contracts";
import type { Contract } from "@/lib/contracts/types";
import { FileSignature, ShoppingCart } from "lucide-react";
import { canGenerateContract } from "@/lib/orders/approval";
import { isFinalized } from "@/lib/orders/finalize";
import { ARRANGE_CONFLICT, applyArranged, arrangeLines } from "@/lib/orders/arrange-client";
import {
  groupLines,
  groupOf,
  moveLine,
  optionRows,
  shiftLine,
  ungroupLines,
  type Arrangement,
} from "@/lib/orders/groups";
import { cn } from "@/lib/utils";
import { orderStage, STAGE_LABEL } from "@/lib/orders/stage";
import { useGuide } from "@/lib/q2c/guide";
import { useGuideProps } from "@/components/q2c/guide-cue";
import { formatBps, formatMoney } from "@/lib/money";
import type { Order } from "@/lib/orders/types";
import { useQtcUi } from "@/lib/q2c/store";
import { useAccess } from "@/components/q2c/access/use-access";
import { totalsOf } from "@/lib/orders/totals";
import { APPROVAL_DISCOUNT_BPS } from "@/lib/pricing/types";

const termsLabel = (o: Order) => {
  const t = [...new Set(o.lines.map((l) => l.termMonths))];
  if (t.length === 0) return "None";
  return t.length === 1 ? (t[0] ? `${t[0]} months` : "One-time") : "Mixed";
};

const WaterfallChart = dynamic(
  () => import("@/components/q2c/charts").then((m) => m.WaterfallChart),
  {
    ssr: false,
    loading: () => <p className="text-sm text-muted-foreground">Loading chart…</p>,
  },
);

export function OrderDetail({ orderId }: { orderId: string }) {
  const [order, setOrder] = useState<Order | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [error, setError] = useState<string | null>(null);
  const showMargin = useQtcUi((s) => s.showMargin);
  const router = useRouter();
  const [generating, setGenerating] = useState(false);
  const { why, whyNotEdit } = useAccess();
  const [pricingLine, setPricingLine] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [folded, setFolded] = useState<Set<string>>(new Set());
  const [groupInput, setGroupInput] = useState("");
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<{ id: string; place: "before" | "after" } | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkMsg, setBulkMsg] = useState<string | null>(null);
  const [bulkDiscount, setBulkDiscount] = useState("");
  const [contracts, setContracts] = useState<ContractRef[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [o, refs] = await Promise.all([
          apiFetch<Order>(`/api/v1/orders/${orderId}`),
          loadContractRefs(),
        ]);
        const a = await apiFetch<Account>(`/api/v1/accounts/${o.accountId}`);
        if (cancelled) return;
        setOrder(o);
        setAccount(a);
        setContracts(refs);
        setError(null);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load order");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [orderId]);

  const [terms, setTerms] = useState<string[]>([]);
  const stage = order ? orderStage(order) : null;
  const publish = useGuide((g) => g.publish);
  useEffect(() => {
    if (order) publish({ orderId: order.id, orderNumber: order.number, stage });
  }, [order, stage, publish]);
  const addGuide = useGuideProps(stage === "proposal");
  const generateGuide = useGuideProps(stage === "ready");
  const cartGuide = useGuideProps(stage === "pricing");
  const [finalizing, setFinalizing] = useState(false);

  /** The same step as Finalize order in the cart: documents are made from the finalized order. */
  async function finalize() {
    if (!order) return;
    setFinalizing(true);
    setError(null);
    try {
      setOrder(
        await apiFetch<Order>(`/api/v1/orders/${order.id}/finalize`, {
          method: "POST",
          body: { rev: order.rev },
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not finalize the order");
    } finally {
      setFinalizing(false);
    }
  }

  async function generateContract() {
    setGenerating(true);
    setError(null);
    try {
      const c = await apiFetch<Contract>("/api/v1/contracts", {
        method: "POST",
        body: { orderId, ...(terms.length ? { terms } : {}) },
      });
      router.push(`/quote-to-cash/contracts/${c.id}`);
    } catch (e) {
      if (e instanceof ApiClientError && e.body?.error.code === "contract_exists") {
        const id = (e.body.error.details as { contractId?: string } | undefined)?.contractId;
        if (id) {
          router.push(`/quote-to-cash/contracts/${id}`);
          return;
        }
      }
      setError(e instanceof Error ? e.message : "Could not generate contract");
      setGenerating(false);
    }
  }

  async function removeLine(lineId: string) {
    try {
      setOrder(
        await apiFetch<Order>(`/api/v1/orders/${orderId}/lines/${lineId}`, { method: "DELETE" }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not remove line");
    }
  }

  const togglePick = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  /** Runs a change on the chosen lines, then reloads the order so totals and approval are current. */
  async function bulkRun(fn: (ids: string[]) => Promise<string>) {
    if (!order) return;
    setBulkBusy(true);
    setBulkMsg(null);
    try {
      const msg = await fn([...picked]);
      setOrder(await apiFetch<Order>(`/api/v1/orders/${orderId}`));
      setPicked(new Set());
      setBulkMsg(msg);
    } catch (e) {
      setBulkMsg(e instanceof Error ? e.message : "The change could not be applied.");
    } finally {
      setBulkBusy(false);
    }
  }
  /** One arrangement at a time: each is computed from the order as shown and carries its rev. */
  const arranging = useRef(false);
  /**
   * Reorders or regroups on the server (nothing is repriced) and mirrors the result here. If the
   * order changed elsewhere first, shows the latest order instead of undoing that change.
   */
  async function arrange(a: Arrangement) {
    if (!order || arranging.current) return;
    arranging.current = true;
    setError(null);
    try {
      const r = await arrangeLines(orderId, order.rev, a);
      if (r.ok) setOrder((o) => (o ? applyArranged(o, r.arranged) : o));
      else {
        setOrder(r.latest);
        setError(ARRANGE_CONFLICT);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not rearrange the lines");
    } finally {
      arranging.current = false;
    }
  }
  /** For the bulk bar, which reloads the order itself afterwards. */
  async function arrangeOrThrow(a: Arrangement) {
    const r = await arrangeLines(orderId, order!.rev, a);
    if (!r.ok) {
      setOrder(r.latest);
      throw new Error(ARRANGE_CONFLICT);
    }
  }
  async function dropOn(targetId: string, place: "before" | "after") {
    const id = dragId;
    setDragId(null);
    setDropAt(null);
    if (!id || id === targetId || !order) return;
    await arrange(moveLine(order.lines, id, targetId, place));
  }
  async function shift(id: string, dir: -1 | 1) {
    const a = order ? shiftLine(order.lines, id, dir) : null;
    if (a) await arrange(a);
  }
  const bulkGroup = () =>
    bulkRun(async (ids) => {
      const name = groupInput.trim();
      if (!name) throw new Error("Type a group name.");
      await arrangeOrThrow(groupLines(order!.lines, new Set(ids), name));
      setFolded((f) => {
        const n = new Set(f);
        n.delete(name);
        return n;
      });
      setGroupInput("");
      return `${ids.length} line${ids.length === 1 ? "" : "s"} grouped as ${name}.`;
    });
  const bulkUngroup = () =>
    bulkRun(async (ids) => {
      await arrangeOrThrow(ungroupLines(order!.lines, new Set(ids)));
      return `${ids.length} line${ids.length === 1 ? "" : "s"} taken out of their groups.`;
    });
  const bulkRemove = () =>
    bulkRun(async (ids) => {
      await apiFetch(`/api/v1/orders/${orderId}/lines/remove`, {
        method: "POST",
        body: { lineIds: ids },
      });
      return `${ids.length} line${ids.length === 1 ? "" : "s"} removed.`;
    });
  const bulkApplyDiscount = () =>
    bulkRun(async (ids) => {
      const pct = Number(bulkDiscount);
      if (!Number.isFinite(pct) || pct < 0 || pct > 40)
        throw new Error("Enter a discount from 0 to 40.");
      const bps = Math.round(pct * 100);
      const edits = order!.lines
        .filter((l) => ids.includes(l.id))
        .map((l) => {
          const { discountBps: _d, discountReason: _r, ...rest } = l.adjust ?? {};
          void _d;
          void _r;
          const adjust =
            bps > 0
              ? { ...rest, discountBps: bps, discountReason: "Bulk discount" }
              : Object.keys(rest).length
                ? rest
                : null;
          return { lineId: l.id, adjust };
        });
      await apiFetch(`/api/v1/orders/${orderId}/lines`, { method: "PATCH", body: { edits } });
      return `${bps / 100}% discount set on ${ids.length} line${ids.length === 1 ? "" : "s"}${bps > APPROVAL_DISCOUNT_BPS ? ". It needs approval." : "."}`;
    });

  if (error && !order) {
    return (
      <>
        <Breadcrumbs
          items={[
            { label: "Quote-to-Cash" },
            { label: "Orders", href: "/quote-to-cash/orders" },
            { label: "Not found" },
          ]}
        />
        <p role="alert" className="text-danger">
          {error}
        </p>
      </>
    );
  }
  if (!order)
    return (
      <p role="status" className="text-muted-foreground">
        Loading order…
      </p>
    );

  // Generating locks the order, so the server asks for its owner (or a manager) and contract:create.
  const generateBlocked = why("contract:create") ?? whyNotEdit("order", order.ownerId);

  // Lines and pricing change only while no contract was generated from the order (as the API enforces).
  const open = isOrderOpen(order, contracts ?? []);
  const generated =
    order.status === "draft"
      ? contracts?.find((c) => c.orderId === order.id && c.kind === "master")
      : undefined;
  const { net: total, rebate, cost } = totalsOf(order.lines);
  const finalized = isFinalized(order);

  return (
    <>
      <Breadcrumbs
        items={[
          { label: "Quote-to-Cash" },
          { label: "Orders", href: "/quote-to-cash/orders" },
          { label: order.number },
        ]}
      />
      <RecordHeader
        title={order.number}
        status={
          <>
            <StatusChip status={order.status === "draft" ? "Draft" : "Active"} />
            {stage ? (
              <Badge data-testid="order-stage" data-stage={stage}>
                {STAGE_LABEL[stage]}
              </Badge>
            ) : null}
          </>
        }
        meta={
          account ? (
            <>
              for{" "}
              <Link
                href={`/quote-to-cash/accounts/${order.accountId}`}
                className="text-link underline"
              >
                {account.name}
              </Link>
              . Owner {userName(order.ownerId)}.
            </>
          ) : null
        }
        actions={
          <>
            <OwnerControl kind="order" id={order.id} ownerId={order.ownerId} />
            {open ? (
              <Button asChild variant="outline" size="sm" {...addGuide}>
                <Link href={`/quote-to-cash/catalog?order=${order.id}`}>
                  <Plus aria-hidden className="size-4" /> Add products
                </Link>
              </Button>
            ) : null}
            <Button asChild variant="outline" size="sm" {...cartGuide}>
              <Link href={`/quote-to-cash/orders/${order.id}/sheet`}>
                <ShoppingCart aria-hidden className="size-4" /> Cart
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href={`/quote-to-cash/orders/${order.id}/quote`}>
                <FileText aria-hidden className="size-4" /> Quote
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href={`/quote-to-cash/orders/${order.id}/proposal`}>
                <Eye aria-hidden className="size-4" /> Customer view
              </Link>
            </Button>
            {order.status === "draft" ? (
              <DeleteRecord
                kind="order"
                id={order.id}
                label={order.number}
                consequence="Its draft contract, if any, goes with it."
                after="/quote-to-cash/orders"
              />
            ) : null}
          </>
        }
      />
      <KeyFigures
        items={[
          { label: "Net total", value: formatMoney(total, order.currency) },
          { label: "Lines", value: order.lines.length },
          { label: "Currency", value: order.currency },
          { label: "Terms", value: termsLabel(order) },
        ]}
      />
      {error ? (
        <p role="alert" className="mt-3 text-danger">
          {error}
        </p>
      ) : null}

      <RecordLayout
        main={
          <section aria-labelledby="lines-h">
            <h2 id="lines-h" className="mb-3 text-lg font-semibold">
              Lines
            </h2>
            {order.lines.length === 0 ? (
              <div
                className="rounded-2xl border border-dashed border-border bg-card p-6"
                data-testid="proposal-empty"
              >
                <p className="font-medium">This order is a proposal. Nothing is configured yet.</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Choose products and configure them, then come back here to price and review.
                </p>
                <Button asChild size="lg" className="mt-4" {...addGuide}>
                  <Link href={`/quote-to-cash/catalog?order=${order.id}`}>
                    <Plus aria-hidden className="size-4" /> Choose products
                  </Link>
                </Button>
              </div>
            ) : order.lines.length > 20 ? (
              <div
                className="rounded-2xl border border-border bg-card p-5"
                data-testid="large-order-note"
              >
                <p className="font-medium">{order.lines.length} lines</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Large orders are easier to work in the spreadsheet view: sort, filter, edit
                  quantity, term and discount in place, and apply changes to many lines at once.
                </p>
                <Link
                  href={`/quote-to-cash/orders/${order.id}/sheet`}
                  className="mt-3 inline-flex h-8 items-center rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground"
                >
                  Open the cart
                </Link>
              </div>
            ) : (
              <>
                {open && order.lines.length > 2 && picked.size > 0 ? (
                  <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        className="size-4"
                        checked={picked.size === order.lines.length}
                        onChange={(e) =>
                          setPicked(
                            e.target.checked ? new Set(order.lines.map((l) => l.id)) : new Set(),
                          )
                        }
                      />
                      Select all lines
                    </label>
                    {picked.size > 0 ? (
                      <div
                        role="region"
                        aria-label="Actions for selected lines"
                        data-testid="line-bulk-bar"
                        className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-muted px-3 py-2"
                      >
                        <span aria-live="polite">{picked.size} selected</span>
                        <label className="flex items-center gap-1">
                          <span className="sr-only">Discount percent for selected lines</span>
                          <input
                            inputMode="decimal"
                            value={bulkDiscount}
                            onChange={(e) => setBulkDiscount(e.target.value)}
                            placeholder="Discount %"
                            className="h-8 w-28 rounded-lg border border-border bg-card px-2"
                          />
                        </label>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={bulkBusy || bulkDiscount.trim() === ""}
                          onClick={bulkApplyDiscount}
                        >
                          Apply discount
                        </Button>
                        <label className="flex items-center gap-1">
                          <span className="sr-only">Group name for selected lines</span>
                          <input
                            value={groupInput}
                            maxLength={40}
                            onChange={(e) => setGroupInput(e.target.value)}
                            placeholder="Group name"
                            data-testid="bulk-group-name"
                            className="h-8 w-32 rounded-lg border border-border bg-card px-2"
                          />
                        </label>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={bulkBusy || groupInput.trim() === ""}
                          onClick={bulkGroup}
                          data-testid="bulk-group"
                        >
                          Group
                        </Button>
                        {order.lines.some((l) => picked.has(l.id) && groupOf(l)) ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={bulkBusy}
                            onClick={bulkUngroup}
                          >
                            Ungroup
                          </Button>
                        ) : null}
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={bulkBusy}
                          onClick={bulkRemove}
                        >
                          <Trash2 aria-hidden className="size-4" /> Remove selected
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())}>
                          Clear
                        </Button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
                {bulkMsg ? (
                  <p role="status" className="mb-3 text-sm" data-testid="line-bulk-result">
                    {bulkMsg}
                  </p>
                ) : null}
                <ul className="grid gap-4">
                  {order.lines.map((l, i) => (
                    <Fragment key={l.id}>
                      {groupOf(l) &&
                      groupOf(l) !== (i === 0 ? null : groupOf(order.lines[i - 1]!)) ? (
                        <li
                          data-testid="line-group-label"
                          className="-mb-2 mt-2 text-sm font-semibold text-muted-foreground"
                          onDragOver={(e) => {
                            if (!dragId) return;
                            e.preventDefault();
                            setDropAt({ id: l.id, place: "before" });
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            void dropOn(l.id, "before");
                          }}
                        >
                          <button
                            type="button"
                            aria-expanded={!folded.has(groupOf(l)!)}
                            onClick={() =>
                              setFolded((f) => {
                                const n = new Set(f);
                                const g = groupOf(l)!;
                                if (n.has(g)) n.delete(g);
                                else n.add(g);
                                return n;
                              })
                            }
                            className="inline-flex items-center gap-1"
                          >
                            {folded.has(groupOf(l)!) ? (
                              <ChevronRight aria-hidden className="size-4" />
                            ) : (
                              <ChevronDown aria-hidden className="size-4" />
                            )}
                            {groupOf(l)}
                            <span className="font-normal">
                              {" "}
                              ({order.lines.filter((x) => groupOf(x) === groupOf(l)).length} lines)
                            </span>
                          </button>
                        </li>
                      ) : null}
                      {groupOf(l) && folded.has(groupOf(l)!) ? null : (
                        <li
                          data-testid="order-line"
                          onDragOver={(e) => {
                            if (!dragId) return;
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
                            "group/row rounded-xl border border-border bg-card p-4",
                            groupOf(l) && "ml-3 border-l-4",
                            dragId === l.id && "opacity-50",
                            dropAt?.id === l.id &&
                              dragId !== l.id &&
                              (dropAt.place === "before"
                                ? "shadow-[0_-3px_0_var(--ring)]"
                                : "shadow-[0_3px_0_var(--ring)]"),
                          )}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            {open && order.lines.length > 1 ? (
                              <span
                                draggable
                                data-testid="order-line-grip"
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
                                className="mt-1 cursor-grab text-muted-foreground"
                              >
                                <GripVertical className="size-4" />
                              </span>
                            ) : null}
                            {open && order.lines.length > 2 ? (
                              <SelectBox
                                always={picked.size > 0}
                                className="mt-1"
                                checked={picked.has(l.id)}
                                onChange={() => togglePick(l.id)}
                                aria-label={`Select ${l.productName}`}
                              />
                            ) : null}
                            <div className="min-w-0 flex-1">
                              <h3 className="font-semibold">
                                <Link
                                  href={`/quote-to-cash/catalog/${l.productId}`}
                                  className="underline-offset-4 hover:underline"
                                >
                                  {l.productName}
                                </Link>
                                {l.adjust ? (
                                  <Badge className="ml-2 align-middle font-normal">
                                    Deal terms edited
                                  </Badge>
                                ) : null}
                              </h3>
                              <p className="text-sm text-muted-foreground">
                                {l.qty} × {l.termMonths ? `${l.termMonths} months` : "one-time"}
                                {optionRows(l).length
                                  ? ` · ${optionRows(l)
                                      .map((o) => `${o.attribute}: ${o.values.join(" + ")}`)
                                      .join(", ")}`
                                  : ""}
                              </p>
                            </div>
                            <div className="text-right">
                              <p className="text-lg font-bold tabular-nums">
                                {formatMoney(l.pricing.netTotalMinor, order.currency)}
                              </p>
                              {l.pricing.rebateMinor > 0 ? (
                                <p className="text-xs text-muted-foreground">
                                  Effective after rebate{" "}
                                  {formatMoney(l.pricing.effectiveNetTotalMinor, order.currency)}
                                </p>
                              ) : null}
                              {showMargin ? (
                                <p className="text-xs text-muted-foreground">
                                  Margin {formatBps(l.pricing.marginBps)}
                                </p>
                              ) : null}
                            </div>
                          </div>
                          <details className="group mt-3">
                            <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground">
                              <ChevronRight
                                aria-hidden
                                className="size-4 transition-transform group-open:rotate-90"
                              />
                              Price trace
                            </summary>
                            <div className="mt-3 grid gap-4">
                              <WaterfallChart steps={l.pricing.steps} currency={order.currency} />
                              <TraceTable
                                steps={l.pricing.steps}
                                currency={order.currency}
                                showMargin={showMargin}
                              />
                              {l.pricing.schedule.length ? (
                                <ScheduleTable
                                  schedule={l.pricing.schedule}
                                  currency={order.currency}
                                  caption="Schedule by contract year"
                                />
                              ) : null}
                            </div>
                          </details>
                          <div className="mt-3 flex flex-wrap gap-2">
                            {open ? (
                              <>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setPricingLine(l.id)}
                                  aria-label={`Edit pricing for ${l.productName}`}
                                >
                                  <SlidersHorizontal aria-hidden className="size-4" /> Edit pricing
                                </Button>
                                {order.lines.length > 1 ? (
                                  <>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      disabled={i === 0}
                                      onClick={() => void shift(l.id, -1)}
                                      aria-label={`Move ${l.productName} up`}
                                    >
                                      <ArrowUp aria-hidden className="size-4" />
                                    </Button>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      disabled={i === order.lines.length - 1}
                                      onClick={() => void shift(l.id, 1)}
                                      aria-label={`Move ${l.productName} down`}
                                    >
                                      <ArrowDown aria-hidden className="size-4" />
                                    </Button>
                                  </>
                                ) : null}
                                <Button
                                  className="ml-auto"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => removeLine(l.id)}
                                  aria-label={`Remove ${l.productName}`}
                                >
                                  <Trash2 aria-hidden className="size-4" /> Remove
                                </Button>
                              </>
                            ) : null}
                          </div>
                        </li>
                      )}
                    </Fragment>
                  ))}
                </ul>
              </>
            )}
            {pricingLine && order.lines.some((l) => l.id === pricingLine) ? (
              <LinePricingDialog
                key={pricingLine}
                order={order}
                line={order.lines.find((l) => l.id === pricingLine)!}
                open
                onClose={() => setPricingLine(null)}
                onSaved={setOrder}
              />
            ) : null}
          </section>
        }
        rail={
          <>
            <section
              aria-labelledby="totals-h"
              className="rounded-2xl border border-border bg-card p-5"
            >
              <h2 id="totals-h" className="mb-2 text-lg font-semibold">
                Totals
              </h2>
              <dl className="grid gap-2 rounded-xl bg-muted p-4 text-sm">
                <div className="flex items-baseline justify-between">
                  <dt>Net total</dt>
                  <dd className="text-xl font-semibold tabular-nums">
                    {formatMoney(total, order.currency)}
                  </dd>
                </div>
                {rebate > 0 ? (
                  <div className="flex justify-between">
                    <dt>Effective after rebates</dt>
                    <dd className="tabular-nums">{formatMoney(total - rebate, order.currency)}</dd>
                  </div>
                ) : null}
                {showMargin ? (
                  <div className="flex justify-between">
                    <dt>Cost</dt>
                    <dd className="tabular-nums">{formatMoney(cost, order.currency)}</dd>
                  </div>
                ) : null}
              </dl>
              {generated ? (
                <>
                  <Button asChild size="lg" className="mt-3 w-full">
                    <Link href={`/quote-to-cash/contracts/${generated.id}`}>
                      <FileSignature aria-hidden className="size-4" /> Open {generated.number}
                    </Link>
                  </Button>
                  <p className="mt-2 text-xs text-muted-foreground" data-testid="order-locked-note">
                    Lines and pricing are locked because contract {generated.number} was generated
                    from this order. To change the deal, delete that contract, edit the order, then
                    generate a new one.
                  </p>
                </>
              ) : (
                <>
                  {order.lines.length && open ? (
                    finalized ? (
                      <p className="mt-3 text-sm" data-testid="order-finalized">
                        Finalized
                        {order.finalized
                          ? ` by ${order.finalized.by} on ${new Date(order.finalized.at).toLocaleDateString("en-US", { timeZone: "UTC" })}`
                          : ""}
                        . Changing a line reopens the cart.
                      </p>
                    ) : (
                      <div
                        className="mt-3 rounded-lg bg-muted p-3 text-sm"
                        data-testid="order-in-cart"
                      >
                        <p>
                          These lines are still in the cart. Price and adjust them there, then
                          finalize the order to generate the proposal or contract.
                        </p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          <Button
                            size="sm"
                            onClick={() => void finalize()}
                            disabled={finalizing || Boolean(generateBlocked)}
                          >
                            {finalizing ? "Finalizing…" : "Finalize order"}
                          </Button>
                          <Button asChild size="sm" variant="outline">
                            <Link href={`/quote-to-cash/orders/${order.id}/sheet`}>Open cart</Link>
                          </Button>
                        </div>
                      </div>
                    )
                  ) : null}
                  <Button
                    size="lg"
                    className="mt-3 w-full"
                    {...generateGuide}
                    onClick={generateContract}
                    disabled={
                      generating ||
                      order.lines.length === 0 ||
                      !finalized ||
                      !canGenerateContract(order) ||
                      Boolean(generateBlocked)
                    }
                    aria-describedby={generateBlocked ? "generate-blocked" : undefined}
                  >
                    <FileSignature aria-hidden className="size-4" />
                    {generating ? "Generating…" : "Generate contract"}
                  </Button>
                </>
              )}
              {!generated && generateBlocked ? (
                <p id="generate-blocked" className="mt-2 text-sm text-muted-foreground">
                  {generateBlocked}
                </p>
              ) : null}
              {order.lines.length && (finalized || generated) ? (
                <Button asChild variant="outline" className="mt-2 w-full">
                  <Link href={`/quote-to-cash/orders/${order.id}/quote`}>
                    <FileText aria-hidden className="size-4" /> Preview as a proposal
                  </Link>
                </Button>
              ) : order.lines.length ? (
                <Button variant="outline" className="mt-2 w-full" disabled>
                  <FileText aria-hidden className="size-4" /> Preview as a proposal
                </Button>
              ) : null}
              {order.lines.length ? (
                <p className="mt-2 text-xs text-muted-foreground">
                  A proposal is a printable quote and creates no record. A contract is the master
                  agreement with an order form, and creates the contract record.
                </p>
              ) : null}
              {order.lines.length && !generated ? (
                <div className="mt-4">
                  <TermsPicker order={order} value={terms} onChange={setTerms} />
                </div>
              ) : null}
              {order.lines.length === 0 ? (
                <p className="mt-2 text-xs text-muted-foreground">
                  Add at least one line to generate a contract.
                </p>
              ) : null}
            </section>
            {open ? (
              <DealHealth order={order} showMargin={showMargin} onApplied={setOrder} />
            ) : null}
            <ApprovalCard order={order} onChange={setOrder} locked={!open} />
            {order.lines.length ? <SyncPanel orderId={order.id} refreshKey={order.rev} /> : null}
            <RelatedRecords type="order" id={order.id} refreshKey={generating ? 1 : 0} />
            <ObligationsPanel kind="order" id={order.id} />
            <HistoryPanel history={order.history} />
            <ActivityPanel
              kind="order"
              id={order.id}
              refreshKey={order.rev * 2 + (generating ? 1 : 0)}
            />
          </>
        }
      />
    </>
  );
}
