"use client";

import { Select } from "@/components/ui/field";
import { periodLabels } from "@/lib/pricing/periods";
import { MAX_MANUAL_DISCOUNT_BPS, type RampPeriod } from "@/lib/pricing/types";

export interface RampDraft {
  period: RampPeriod;
  /** Share of the commitment per period, as percent strings. */
  share: string[];
  /** Extra discount per period, as percent strings. */
  discount: string[];
}

const toBps = (v: string) => Math.round(Number(v) * 100);

export const rampDraftInvalid = (d: RampDraft): boolean =>
  d.share.some((r) => !Number.isFinite(toBps(r)) || toBps(r) < 0 || toBps(r) > 10_000) ||
  d.discount.some(
    (r) =>
      !Number.isFinite(toBps(r || "0")) ||
      toBps(r || "0") < 0 ||
      toBps(r || "0") > MAX_MANUAL_DISCOUNT_BPS,
  );

/**
 * Ramp by period: choose yearly, quarterly or monthly, then set each period's share of the
 * commitment and an extra discount. Defaults follow the catalog ramp.
 */
export function RampEditor({
  dimension,
  termMonths,
  draft,
  onPeriod,
  onChange,
  idPrefix = "ramp",
}: {
  dimension: "quantity" | "price";
  termMonths: number;
  draft: RampDraft;
  onPeriod: (p: RampPeriod) => void;
  onChange: (d: RampDraft) => void;
  idPrefix?: string;
}) {
  const labels = periodLabels(termMonths, draft.period);
  const what = dimension === "quantity" ? "Quantity share (%)" : "Price share (%)";
  const set = (key: "share" | "discount", i: number, v: string) =>
    onChange({ ...draft, [key]: draft[key].map((x, j) => (j === i ? v : x)) });
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium">Ramp by period</legend>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <label htmlFor={`${idPrefix}-period`} className="text-sm">
          Set the ramp
        </label>
        <Select
          id={`${idPrefix}-period`}
          className="h-9 w-auto"
          value={draft.period}
          onChange={(e) => onPeriod(e.target.value as RampPeriod)}
        >
          <option value="yearly">Yearly</option>
          <option value="quarterly">Quarterly</option>
          <option value="monthly">Monthly</option>
        </Select>
      </div>
      <div
        className="max-h-60 overflow-auto rounded-xl border border-border"
        role="region"
        aria-label="Ramp periods, scrollable"
        tabIndex={0}
      >
        <table className="w-full text-sm">
          <caption className="sr-only">
            Quantity or price share and extra discount for each period
          </caption>
          <thead className="sticky top-0 bg-card">
            <tr className="border-b border-border text-left text-xs text-muted-foreground">
              <th scope="col" className="px-3 py-2 font-medium">
                Period
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {what}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Extra discount (%)
              </th>
            </tr>
          </thead>
          <tbody>
            {labels.map((l, i) => (
              <tr key={l} className="border-b border-border last:border-0">
                <th scope="row" className="px-3 py-1 text-left font-medium">
                  {l}
                </th>
                <td className="px-3 py-1">
                  <input
                    aria-label={`${l} ${what}`}
                    inputMode="decimal"
                    value={draft.share[i] ?? ""}
                    onChange={(e) => set("share", i, e.target.value)}
                    className="h-8 w-24 rounded-md border border-border bg-card px-2 tabular-nums"
                  />
                </td>
                <td className="px-3 py-1">
                  <input
                    aria-label={`${l} extra discount (%)`}
                    inputMode="decimal"
                    value={draft.discount[i] ?? ""}
                    placeholder="0"
                    onChange={(e) => set("discount", i, e.target.value)}
                    className="h-8 w-24 rounded-md border border-border bg-card px-2 tabular-nums"
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </fieldset>
  );
}
