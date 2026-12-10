"use client";

import { ChevronDown, ChevronRight, GripVertical } from "lucide-react";
import {
  HEADER_H,
  OPT_LINE_H,
  belowCost,
  billingOf,
  discText,
  needsApproval,
  productOf,
  upliftPct,
  type Col,
  type Item,
} from "@/components/q2c/sheet/columns";
import { formatBps, formatMoney, type Currency } from "@/lib/money";
import { optionRows } from "@/lib/orders/groups";
import type { OrderLine } from "@/lib/orders/types";
import { listOf } from "@/lib/pricing/list";
import { cn } from "@/lib/utils";

/** Rows and cell contents of the pricing grid. The sheet owns all state and passes handlers in. */

export function GroupHeaderRow({
  it,
  index,
  colCount,
  currency,
  locked,
  allIn,
  dropBefore,
  onDragOver,
  onDrop,
  onSelectAll,
  onToggleFold,
}: {
  it: Extract<Item, { kind: "header" }>;
  /** Position among the grid's body items, for aria-rowindex. */
  index: number;
  colCount: number;
  currency: Currency;
  locked: boolean;
  /** Every member line is selected. */
  allIn: boolean;
  /** A dragged line would land above this header. */
  dropBefore: boolean;
  onDragOver: (e: React.DragEvent) => void;
  onDrop: (e: React.DragEvent) => void;
  onSelectAll: () => void;
  onToggleFold: () => void;
}) {
  return (
    <div
      role="row"
      aria-rowindex={index + 2}
      data-testid="group-header"
      onDragOver={onDragOver}
      onDrop={onDrop}
      className={cn(
        "absolute left-0 flex items-center border-b border-border bg-muted text-sm",
        dropBefore && "shadow-[inset_0_2px_0_var(--ring)]",
      )}
      style={{ top: it.top, height: HEADER_H, width: "100%" }}
    >
      <div role="gridcell" aria-colspan={colCount} className="flex min-w-0 items-center gap-3 px-3">
        <input
          type="checkbox"
          tabIndex={-1}
          aria-label={`Select every line in ${it.group}`}
          checked={allIn}
          disabled={locked}
          onChange={onSelectAll}
        />
        <button
          type="button"
          tabIndex={-1}
          aria-expanded={!it.collapsed}
          onClick={onToggleFold}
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
          {it.count} {it.count === 1 ? "line" : "lines"}, net {formatMoney(it.net, currency)}
        </span>
      </div>
    </div>
  );
}

export function OptionsRow({
  it,
  index,
  colCount,
  line: l,
}: {
  it: Extract<Item, { kind: "opts" }>;
  index: number;
  colCount: number;
  line: OrderLine;
}) {
  return (
    <div
      role="row"
      aria-rowindex={index + 2}
      data-testid="line-options"
      className="absolute left-0 flex border-b border-border bg-muted/40 text-sm"
      style={{ top: it.top, height: it.height, width: "100%" }}
    >
      <div role="gridcell" aria-colspan={colCount} className="px-3 py-1.5">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 pl-20">
          {optionRows(l).map((o) => (
            <div key={o.attribute} className="contents">
              <dt className="text-muted-foreground" style={{ height: OPT_LINE_H }}>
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

/** What a line's cell shows when it is not being edited. */
export function CellContent({
  col: c,
  line: l,
  n,
  currency: cur,
  locked,
  selected: isSel,
  canArrange,
  optsOpen,
  onToggleSelect,
  onDragStart,
  onDragEnd,
  onToggleOpts,
  onEditTerms,
}: {
  col: Col;
  line: OrderLine;
  /** The line's number on the order, 1-based. */
  n: number;
  currency: Currency;
  locked: boolean;
  selected: boolean;
  canArrange: boolean;
  optsOpen: boolean;
  onToggleSelect: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onToggleOpts: () => void;
  onEditTerms: () => void;
}): React.ReactNode {
  if (c.id === "sel")
    return (
      <input
        type="checkbox"
        tabIndex={-1}
        aria-label={`Select line ${n}`}
        checked={isSel}
        disabled={locked}
        onChange={onToggleSelect}
      />
    );
  if (c.id === "n")
    return (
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
              onDragStart();
            }}
            onDragEnd={onDragEnd}
            className="cursor-grab text-muted-foreground"
          >
            <GripVertical className="size-4" />
          </span>
        ) : null}
        {n}
      </span>
    );
  if (c.id === "product")
    return (
      <span className="flex min-w-0 items-center gap-1">
        {optionRows(l).length ? (
          <button
            type="button"
            tabIndex={-1}
            data-testid="line-options-toggle"
            aria-expanded={optsOpen}
            aria-label={`${optsOpen ? "Hide" : "Show"} options for line ${n}`}
            onClick={(e) => {
              e.stopPropagation();
              onToggleOpts();
            }}
            className="shrink-0 text-muted-foreground hover:text-foreground"
          >
            {optsOpen ? (
              <ChevronDown aria-hidden className="size-4" />
            ) : (
              <ChevronRight aria-hidden className="size-4" />
            )}
          </button>
        ) : (
          <span className="inline-block w-4 shrink-0" aria-hidden />
        )}
        <span className="truncate" title={`${l.productName} (${l.sku})`}>
          {l.productName} <span className="text-muted-foreground">{l.sku}</span>
        </span>
      </span>
    );
  if (c.id === "list") return formatMoney(listOf(l.pricing), cur);
  if (c.id === "net") return <strong>{formatMoney(l.pricing.netTotalMinor, cur)}</strong>;
  if (c.id === "margin") return formatBps(l.pricing.marginBps);
  if (c.id === "flag")
    return (
      <span className="flex gap-1">
        {belowCost(l) ? (
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-danger">Below cost</span>
        ) : null}
        {needsApproval(l) ? (
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-[var(--warning)]">
            Approval
          </span>
        ) : null}
      </span>
    );
  if (c.id === "terms")
    return locked ? null : (
      <button
        type="button"
        tabIndex={-1}
        className="text-link underline"
        onClick={onEditTerms}
        aria-label={`Edit deal terms for line ${n}`}
      >
        Edit
      </button>
    );
  if (c.id === "category") return productOf(l)?.category ?? "";
  if (c.id === "cost") return formatMoney(l.pricing.costTotalMinor, cur);
  if (c.id === "profit")
    return formatMoney(l.pricing.netTotalMinor - l.pricing.costTotalMinor, cur);
  if (c.id === "uplift") {
    const u = upliftPct(l);
    return u === null ? "n/a" : `${u}%`;
  }
  if (c.id === "billing") {
    const b = billingOf(l);
    return b ? (b === "annual" ? "Annual" : "Quarterly") : "Upfront";
  }
  if (c.id === "ramp") {
    const per = l.pricing.periods;
    return per?.length ? (
      locked ? (
        `${per.length} periods`
      ) : (
        <button
          type="button"
          tabIndex={-1}
          className="text-link underline"
          onClick={onEditTerms}
          aria-label={`Edit ramp periods for line ${n}`}
        >
          {per.length} {l.adjust?.rampPeriod ?? "yearly"} periods
        </button>
      )
    ) : (
      "n/a"
    );
  }
  if (c.edit === "qty") return l.qty.toLocaleString();
  if (c.edit === "term") return l.termMonths ? l.termMonths : "One-time";
  if (c.edit === "disc") return discText(l);
  return null;
}
