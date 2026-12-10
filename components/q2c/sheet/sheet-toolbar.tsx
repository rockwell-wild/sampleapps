"use client";

import { ArrowDown, ArrowUp, FolderMinus, FolderPlus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import type { Only, sheetStats } from "@/components/q2c/sheet/layout";
import { formatBps, formatMoney, type Currency } from "@/lib/money";

/** The text filter and the All / Needs approval / Below cost switch. */
export function FilterBar({
  query,
  onQuery,
  only,
  onOnly,
}: {
  query: string;
  onQuery: (v: string) => void;
  only: Only;
  onOnly: (v: Only) => void;
}) {
  return (
    <>
      <label className="sr-only" htmlFor="sheet-search">
        Filter lines
      </label>
      <Input
        id="sheet-search"
        placeholder="Filter by product or SKU"
        value={query}
        onChange={(e) => onQuery(e.target.value)}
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
          onClick={() => onOnly(v)}
        >
          {label}
        </Button>
      ))}
    </>
  );
}

/** The totals strip above the pricing grid. */
export function SheetStats({
  stats,
  currency: cur,
}: {
  stats: ReturnType<typeof sheetStats>;
  currency: Currency;
}) {
  return (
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
  );
}

/** Actions on the selected lines. The sheet shows it only while lines are selected and pricing is open. */
export function BulkBar({
  count,
  busy,
  discount,
  onDiscount,
  onApplyDiscount,
  onGroup,
  canUngroup,
  onUngroup,
  canArrange,
  onShift,
  onRemove,
  onClear,
}: {
  count: number;
  busy: boolean;
  /** The Discount % field's text. */
  discount: string;
  onDiscount: (v: string) => void;
  onApplyDiscount: () => void;
  onGroup: () => void;
  /** Some selected line is in a group. */
  canUngroup: boolean;
  onUngroup: () => void;
  /** Lines are in arranged order (no sort or filter), so Move up and Move down work. */
  canArrange: boolean;
  onShift: (dir: -1 | 1) => void;
  onRemove: () => void;
  onClear: () => void;
}) {
  return (
    <div
      className="glass mt-3 flex flex-wrap items-center gap-2 rounded-2xl border border-border px-4 py-2"
      role="region"
      aria-label="Bulk actions"
    >
      <strong className="text-sm">{count} selected</strong>
      <label htmlFor="bulk-disc" className="text-sm text-muted-foreground">
        Discount %
      </label>
      <Input
        id="bulk-disc"
        inputMode="decimal"
        value={discount}
        onChange={(e) => onDiscount(e.target.value)}
        className="h-8 w-20"
      />
      <Button size="sm" disabled={busy || discount.trim() === ""} onClick={onApplyDiscount}>
        Apply to selected
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        data-testid="group-selected"
        onClick={onGroup}
      >
        <FolderPlus aria-hidden className="size-4" /> Group
      </Button>
      {canUngroup ? (
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          data-testid="ungroup-selected"
          onClick={onUngroup}
        >
          <FolderMinus aria-hidden className="size-4" /> Ungroup
        </Button>
      ) : null}
      {count === 1 ? (
        <>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            blockedReason={canArrange ? undefined : "Clear the sort and filters to reorder"}
            onClick={() => onShift(-1)}
          >
            <ArrowUp aria-hidden className="size-4" /> Move up
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            blockedReason={canArrange ? undefined : "Clear the sort and filters to reorder"}
            onClick={() => onShift(1)}
          >
            <ArrowDown aria-hidden className="size-4" /> Move down
          </Button>
        </>
      ) : null}
      <Button size="sm" variant="outline" disabled={busy} onClick={onRemove}>
        <Trash2 aria-hidden className="size-4" /> Remove
      </Button>
      <Button size="sm" variant="ghost" onClick={onClear}>
        Clear
      </Button>
    </div>
  );
}
