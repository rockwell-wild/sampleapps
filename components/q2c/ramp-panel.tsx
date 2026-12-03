"use client";

import { useState } from "react";
import { RampEditor, rampDraftInvalid, type RampDraft } from "@/components/q2c/ramp-editor";
import { Button } from "@/components/ui/button";
import { getProduct } from "@/lib/catalog";
import { formatMoney } from "@/lib/money";
import type { Order, OrderLine } from "@/lib/orders/types";
import { defaultRampBps } from "@/lib/pricing/periods";
import type { PriceAdjust, RampPeriod } from "@/lib/pricing/types";

/** JSON with sorted keys, so two equal adjust objects compare equal whatever their key order. */
const stable = (v: unknown): string =>
  JSON.stringify(v, (_k, x) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b)))
      : x,
  );

const toBps = (v: string) => Math.round(Number(v) * 100);
const fromBps = (b: number | undefined) => (b === undefined ? "" : String(b / 100));

function draftFor(line: OrderLine, period: RampPeriod): RampDraft {
  const years = getProduct(line.productId)?.ramp?.years ?? [];
  const base = defaultRampBps(years, line.termMonths, period);
  const same = (line.adjust?.rampPeriod ?? "yearly") === period;
  return {
    period,
    share: base.map((b, i) => fromBps((same ? line.adjust?.rampBps?.[i] : undefined) ?? b)),
    discount: base.map((_, i) => (same ? fromBps(line.adjust?.periodDiscountBps?.[i]) : "") || ""),
  };
}

/** The adjust object after applying a ramp draft to a line, keeping its other deal terms. */
export function adjustWithRamp(line: OrderLine, d: RampDraft): PriceAdjust | null {
  const years = getProduct(line.productId)?.ramp?.years ?? [];
  const base = defaultRampBps(years, line.termMonths, d.period);
  const { rampBps: _a, rampPeriod: _b, periodDiscountBps: _c, ...rest } = line.adjust ?? {};
  void _a;
  void _b;
  void _c;
  const next: PriceAdjust = { ...rest };
  if (d.period !== "yearly") next.rampPeriod = d.period;
  if (d.period !== "yearly" || d.share.some((r, i) => toBps(r) !== base[i]))
    next.rampBps = d.share.map(toBps);
  if (d.discount.some((x) => toBps(x || "0") > 0))
    next.periodDiscountBps = d.discount.map((x) => toBps(x || "0"));
  return Object.keys(next).length ? next : null;
}

/**
 * Ramp breakout for one pricing-sheet line: set the ramp monthly, quarterly or yearly, change each
 * period's quantity share and discount, and see every period's resulting price. Remount with a new
 * key when the line or its revision changes.
 */
export function RampPanel({
  order,
  line,
  locked,
  busy,
  onApply,
}: {
  order: Order;
  line: OrderLine;
  locked: boolean;
  busy: boolean;
  onApply: (adjust: PriceAdjust | null) => Promise<boolean>;
}) {
  const product = getProduct(line.productId);
  const [draft, setDraft] = useState<RampDraft>(() =>
    draftFor(line, line.adjust?.rampPeriod ?? "yearly"),
  );
  const periods = line.pricing.periods ?? [];
  const invalid = rampDraftInvalid(draft);
  const next = adjustWithRamp(line, draft);
  const dirty = stable(next) !== stable(line.adjust ?? null);
  return (
    <aside
      aria-label={`Ramp breakout, ${line.productName}`}
      data-testid="ramp-panel"
      className="flex max-h-[max(20rem,calc(100dvh-21rem))] flex-col gap-3 overflow-y-auto rounded-2xl border border-border bg-card p-4"
    >
      <div>
        <h2 className="text-base font-semibold">Ramp breakout</h2>
        <p className="text-sm text-muted-foreground">
          {line.productName}, {line.qty.toLocaleString("en-US")} seats over {line.termMonths} months
        </p>
      </div>
      {locked ? (
        <p className="text-sm text-muted-foreground">
          This order is locked, so the ramp is read-only.
        </p>
      ) : (
        <>
          <RampEditor
            dimension={product?.ramp?.dimension ?? "quantity"}
            termMonths={line.termMonths}
            draft={draft}
            idPrefix="sheet-ramp"
            onPeriod={(p) => setDraft(draftFor(line, p))}
            onChange={setDraft}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={busy || invalid || !dirty}
              onClick={() => void onApply(next)}
            >
              Apply ramp
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => {
                const reset = draftFor({ ...line, adjust: undefined }, "yearly");
                setDraft(reset);
                void onApply(adjustWithRamp(line, reset));
              }}
            >
              Reset to catalog
            </Button>
          </div>
        </>
      )}
      {periods.length ? (
        <div
          role="region"
          aria-label="Priced periods, scrollable"
          tabIndex={0}
          className="max-h-48 overflow-auto rounded-xl border border-border"
        >
          <table className="w-full text-sm">
            <caption className="sr-only">Priced periods for this line</caption>
            <thead className="sticky top-0 bg-card text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-1.5 font-medium">
                  Period
                </th>
                <th scope="col" className="px-3 py-1.5 text-right font-medium">
                  Qty
                </th>
                <th scope="col" className="px-3 py-1.5 text-right font-medium">
                  Net
                </th>
              </tr>
            </thead>
            <tbody>
              {periods.map((p) => (
                <tr key={p.index} className="border-t border-border">
                  <th scope="row" className="px-3 py-1 text-left font-normal">
                    {p.label}
                  </th>
                  <td className="px-3 py-1 text-right tabular-nums">
                    {p.qty.toLocaleString("en-US")}
                  </td>
                  <td className="px-3 py-1 text-right tabular-nums">
                    {formatMoney(p.netMinor, order.currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </aside>
  );
}
