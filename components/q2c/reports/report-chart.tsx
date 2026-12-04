"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { totals } from "@/lib/reports/chart";
import { formatValue } from "@/lib/reports/format";
import type { ChartData } from "@/lib/reports/types";

export const SERIES_COLORS = [
  "var(--chart-total)",
  "var(--chart-alt)",
  "var(--chart-up)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--chart-6)",
];
export const colorOf = (i: number) => SERIES_COLORS[i % SERIES_COLORS.length]!;

const legendText = (v: string) => <span style={{ color: "var(--muted-foreground)" }}>{v}</span>;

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

const axisMoney = (kind: ChartData["kind"]) => (v: number) =>
  kind === "money"
    ? new Intl.NumberFormat("en-US", {
        notation: "compact",
        style: "currency",
        currency: "USD",
      }).format(v / 100)
    : kind === "percent"
      ? `${(v / 100).toFixed(0)}%`
      : new Intl.NumberFormat("en-US", { notation: "compact" }).format(v);

/** Columns (stacked when there are several series), lines and donuts. */
export function PlotChart({
  type,
  c,
  height = 220,
  onSelect,
}: {
  type: "column" | "line" | "donut";
  c: ChartData;
  height?: number;
  onSelect?: (label: string) => void;
}) {
  const data = c.categories.map((cat, i) => ({
    name: cat,
    ...Object.fromEntries(c.series.map((s, si) => [`s${si}`, s.values[i] ?? 0])),
    total: totals(c)[i],
  }));
  const tip = (
    <Tooltip
      cursor={{ fill: "var(--muted)" }}
      formatter={(v, name) => [formatValue(c.kind, Number(v)), String(name)]}
      contentStyle={{
        background: "var(--card)",
        border: "1px solid var(--border)",
        borderRadius: 8,
        color: "var(--foreground)",
        fontSize: 12,
      }}
    />
  );
  const axes = (
    <>
      <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
      <XAxis
        dataKey="name"
        tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
        interval="preserveStartEnd"
      />
      <YAxis
        width={56}
        tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
        tickFormatter={axisMoney(c.kind)}
      />
    </>
  );
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        {type === "donut" ? (
          <PieChart>
            <Pie
              data={data.map((d) => ({ name: d.name, value: d.total }))}
              dataKey="value"
              nameKey="name"
              innerRadius="55%"
              outerRadius="85%"
              paddingAngle={1}
              isAnimationActive={false}
              stroke="var(--card)"
              onClick={(d) => onSelect?.(String((d as { name?: string }).name))}
            >
              {data.map((d, i) => (
                <Cell key={d.name} fill={colorOf(i)} />
              ))}
            </Pie>
            {tip}
            <Legend iconType="square" wrapperStyle={{ fontSize: 12 }} formatter={legendText} />
          </PieChart>
        ) : type === "line" ? (
          <LineChart data={data} margin={{ left: 0, right: 12, top: 8 }}>
            {axes}
            {tip}
            {c.series.map((s, i) => (
              <Line
                key={s.name}
                type="monotone"
                dataKey={`s${i}`}
                name={s.name}
                stroke={colorOf(i)}
                strokeWidth={2}
                dot={{ r: 3 }}
                isAnimationActive={false}
              />
            ))}
            {c.series.length > 1 ? (
              <Legend wrapperStyle={{ fontSize: 12 }} formatter={legendText} />
            ) : null}
          </LineChart>
        ) : (
          <BarChart data={data} margin={{ left: 0, right: 12, top: 8 }}>
            {axes}
            {tip}
            {c.series.map((s, i) => (
              <Bar
                key={s.name}
                dataKey={`s${i}`}
                name={s.name}
                stackId="a"
                fill={colorOf(i)}
                isAnimationActive={false}
                onClick={(d) => onSelect?.(String((d as { name?: string }).name))}
              />
            ))}
            {c.series.length > 1 ? (
              <Legend wrapperStyle={{ fontSize: 12 }} formatter={legendText} />
            ) : null}
          </BarChart>
        )}
      </ResponsiveContainer>
    </div>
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
