"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { EXPONENT, formatBps, formatMoney, type Currency } from "@/lib/money";
import type { ScheduleRow } from "@/lib/pricing/types";
import { buildWaterfall, type WaterfallRow } from "@/lib/pricing/waterfall";
import type { TraceStep } from "@/lib/pricing/types";
import { useQtcUi } from "@/lib/q2c/store";

/** Display-only conversion for chart geometry; all real math stays in integer minor units. */
const toMajor = (minor: number, c: Currency) => minor / 10 ** EXPONENT[c];
const compact = (minor: number, c: Currency) =>
  new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(
    toMajor(minor, c),
  );

export function WaterfallChart({ steps, currency }: { steps: TraceStep[]; currency: Currency }) {
  const showMargin = useQtcUi((s) => s.showMargin);
  const rows = buildWaterfall(steps);
  const data = rows.map((r) => ({
    ...r,
    base: toMajor(r.base, currency),
    up: toMajor(r.up, currency),
    down: toMajor(r.down, currency),
    total: toMajor(r.total, currency),
  }));
  const summary = rows
    .map(
      (r) =>
        `${r.label}: ${formatMoney(r.valueMinor, currency)}${showMargin ? `, margin ${formatBps(r.marginBps)}` : ""}`,
    )
    .join("; ");
  return (
    <figure className="m-0">
      <div role="img" aria-label={`Price waterfall. ${summary}`} className="h-[22rem] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            layout="vertical"
            margin={{ left: 8, right: 24, top: 8, bottom: 8 }}
          >
            <CartesianGrid horizontal={false} />
            <XAxis
              type="number"
              tickFormatter={(v: number) =>
                new Intl.NumberFormat("en-US", { notation: "compact" }).format(v)
              }
            />
            <YAxis type="category" dataKey="label" width={190} tick={{ fontSize: 12 }} />
            <Tooltip
              cursor={{ fill: "var(--muted)" }}
              content={({ active, payload }) => {
                const row = payload?.[0]?.payload as
                  (WaterfallRow & Record<string, number>) | undefined;
                if (!active || !row) return null;
                const orig = rows.find((r) => r.key === row.key)!;
                return (
                  <div className="rounded-md border border-border bg-card p-2 text-xs shadow">
                    <div className="font-semibold">{orig.label}</div>
                    <div>
                      {orig.total ? "Total" : "Change"}: {formatMoney(orig.valueMinor, currency)}
                    </div>
                    <div>Running: {formatMoney(orig.runningMinor, currency)}</div>
                    {showMargin ? <div>Margin: {formatBps(orig.marginBps)}</div> : null}
                  </div>
                );
              }}
            />
            <Bar dataKey="base" stackId="w" fill="transparent" isAnimationActive={false} />
            <Bar dataKey="up" stackId="w" isAnimationActive={false}>
              {data.map((d) => (
                <Cell key={d.key} className="fill-[var(--chart-up)]" />
              ))}
            </Bar>
            <Bar dataKey="down" stackId="w" isAnimationActive={false}>
              {data.map((d) => (
                <Cell key={d.key} className="fill-[var(--chart-down)]" />
              ))}
            </Bar>
            <Bar dataKey="total" stackId="w" isAnimationActive={false}>
              {data.map((d) => (
                <Cell key={d.key} className="fill-[var(--chart-total)]" />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="mt-2 text-xs text-muted-foreground">
        Blue bars are totals, green adds, red discounts. The table below lists every step with its
        reason.
      </figcaption>
    </figure>
  );
}

export function ScheduleChart({
  schedule,
  currency,
}: {
  schedule: ScheduleRow[];
  currency: Currency;
}) {
  const data = schedule.map((r) => ({
    year: `Year ${r.year}`,
    List: toMajor(r.listMinor, currency),
    Net: toMajor(r.netMinor, currency),
  }));
  const summary = schedule
    .map((r) => `Year ${r.year}: net ${formatMoney(r.netMinor, currency)}`)
    .join("; ");
  return (
    <div role="img" aria-label={`Net amount by contract year. ${summary}`} className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ left: 8, right: 16, top: 8, bottom: 8 }}>
          <CartesianGrid vertical={false} />
          <XAxis dataKey="year" />
          <YAxis
            tickFormatter={(v: number) =>
              compact(Math.round(v * 10 ** EXPONENT[currency]), currency)
            }
            width={56}
          />
          <Tooltip
            formatter={(v) =>
              formatMoney(Math.round(Number(v) * 10 ** EXPONENT[currency]), currency)
            }
            contentStyle={{
              background: "var(--card)",
              border: "1px solid var(--border)",
              color: "var(--foreground)",
            }}
          />
          <Legend />
          <Bar dataKey="List" isAnimationActive={false}>
            {data.map((d) => (
              <Cell key={d.year} className="fill-[var(--chart-alt)]" />
            ))}
          </Bar>
          <Bar dataKey="Net" isAnimationActive={false}>
            {data.map((d) => (
              <Cell key={d.year} className="fill-[var(--chart-total)]" />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
