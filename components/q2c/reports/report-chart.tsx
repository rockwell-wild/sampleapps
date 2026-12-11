"use client";

import dynamic from "next/dynamic";
import { totals } from "@/lib/reports/chart";
import { formatValue } from "@/lib/reports/format";
import type { ChartData } from "@/lib/reports/types";
import { useNearViewport } from "@/components/q2c/use-near-viewport";

export { SERIES_COLORS, colorOf } from "./chart-colors";
import { colorOf } from "./chart-colors";

/** The chart in words, for the one thing a screen reader can do with a picture. */
function describe(title: string, c: ChartData): string {
  const t = totals(c);
  const parts = c.categories
    .slice(0, 12)
    .map(
      (cat, i) =>
        `${cat}: ${formatValue(c.kind, c.series.length === 1 ? c.series[0]!.values[i] : t[i], true)}`,
    );
  return `${title}. ${parts.join("; ")}${c.categories.length > 12 ? `; and ${c.categories.length - 12} more` : ""}`;
}

function Legend2({ c }: { c: ChartData }) {
  if (c.series.length < 2) return null;
  return (
    <ul
      className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground"
      aria-label="Legend"
    >
      {c.series.map((s, i) => (
        <li key={s.name} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className="inline-block size-2.5 rounded-sm"
            style={{ background: colorOf(i) }}
          />
          {s.name}
        </li>
      ))}
    </ul>
  );
}

interface Pick {
  any: boolean;
  has: (label: string) => boolean;
  toggle: (label: string) => void;
  name: (label: string) => string;
  Box: React.ComponentType<{ label: string }>;
}

/** Horizontal bars, stacked when there is more than one series. Rows can be selected. */
export function BarsChart({
  c,
  onSelect,
  pick,
}: {
  c: ChartData;
  onSelect?: (label: string) => void;
  pick?: Pick;
}) {
  const t = totals(c);
  const max = Math.max(1, ...t);
  return (
    <>
      <ul className="grid gap-2.5" aria-label="Values">
        {c.categories.map((cat, i) => (
          <li
            key={cat}
            className="group/row grid grid-cols-[auto_minmax(0,8rem)_1fr_auto] items-center gap-2.5 text-sm"
          >
            {pick ? <pick.Box label={cat} /> : <span className="w-0" />}
            {onSelect ? (
              <button
                type="button"
                onClick={() => onSelect(cat)}
                className="truncate text-left hover:underline focus-visible:underline"
                title={`Open the records behind ${cat}`}
              >
                {cat}
              </button>
            ) : (
              <span className="truncate" title={cat}>
                {cat}
              </span>
            )}
            <span aria-hidden className="flex h-4 overflow-hidden rounded bg-muted">
              {c.series.map((s, si) => {
                const v = Math.max(0, s.values[i] ?? 0);
                return (
                  <span
                    key={s.name}
                    className="block h-4"
                    style={{ width: `${(v / max) * 100}%`, background: colorOf(si) }}
                  />
                );
              })}
            </span>
            <span className="tabular-nums" title={formatValue(c.kind, t[i])}>
              {formatValue(c.kind, c.series.length === 1 ? c.series[0]!.values[i] : t[i], true)}
            </span>
          </li>
        ))}
      </ul>
      <Legend2 c={c} />
    </>
  );
}

/** A funnel: each stage as wide as its value, centered. Reads top to bottom in stage order. */
export function FunnelBars({
  c,
  onSelect,
  pick,
}: {
  c: ChartData;
  onSelect?: (label: string) => void;
  pick?: Pick;
}) {
  const t = totals(c);
  const max = Math.max(1, ...t);
  return (
    <ul className="grid gap-1.5" aria-label="Stages">
      {c.categories.map((cat, i) => (
        <li
          key={cat}
          className="group/row grid grid-cols-[auto_minmax(0,7rem)_1fr_auto] items-center gap-2.5 text-sm"
        >
          {pick ? <pick.Box label={cat} /> : <span className="w-0" />}
          {onSelect ? (
            <button
              type="button"
              onClick={() => onSelect(cat)}
              className="truncate text-left hover:underline focus-visible:underline"
              title={`Open the records behind ${cat}`}
            >
              {cat}
            </button>
          ) : (
            <span className="truncate">{cat}</span>
          )}
          <span aria-hidden className="flex h-6 items-center justify-center">
            <span
              className="block h-6 rounded"
              style={{
                width: `${Math.max(3, (t[i]! / max) * 100)}%`,
                background: "var(--chart-total)",
                opacity: 1 - Math.min(0.55, i * 0.1),
              }}
            />
          </span>
          <span className="tabular-nums">
            {formatValue(c.kind, c.series.length === 1 ? c.series[0]!.values[i] : t[i], true)}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** A half-circle gauge: how far the value is toward the full scale. */
export function Gauge({
  value,
  max,
  text,
  label,
}: {
  value: number | null;
  max: number;
  text: string;
  label: string;
}) {
  const pct = value === null || max <= 0 ? 0 : Math.max(0, Math.min(1, value / max));
  const r = 54;
  const arc = Math.PI * r;
  return (
    <div className="flex flex-col items-center">
      <svg
        viewBox="0 0 140 80"
        className="w-full max-w-[11rem]"
        role="img"
        aria-label={`${label}: ${text}`}
      >
        <path
          d="M 16 70 A 54 54 0 0 1 124 70"
          fill="none"
          stroke="var(--muted)"
          strokeWidth="12"
          strokeLinecap="round"
        />
        <path
          d="M 16 70 A 54 54 0 0 1 124 70"
          fill="none"
          stroke="var(--chart-total)"
          strokeWidth="12"
          strokeLinecap="round"
          strokeDasharray={`${arc * pct} ${arc}`}
        />
      </svg>
      <p className="-mt-6 text-xl font-semibold tabular-nums" data-testid="kpi-value">
        {text}
      </p>
    </div>
  );
}

/** Wraps a picture so a screen reader gets its numbers. */
export function ChartFrame({
  title,
  c,
  children,
}: {
  title: string;
  c: ChartData;
  children: React.ReactNode;
}) {
  return (
    <div role="img" aria-label={describe(title, c)}>
      {children}
    </div>
  );
}

const LazyPlot = dynamic(() => import("./plot-chart").then((m) => m.PlotChart), { ssr: false });

/**
 * Columns, lines and donuts. The charting library is a large download, so it loads after the page is
 * usable, and each chart draws when it nears the viewport (its space is held until then).
 */
export function PlotChart(props: React.ComponentProps<typeof LazyPlot>) {
  const [ref, near] = useNearViewport<HTMLDivElement>();
  return (
    <div ref={ref} style={{ minHeight: props.height ?? 220 }} className="w-full">
      {near ? <LazyPlot {...props} /> : null}
    </div>
  );
}
