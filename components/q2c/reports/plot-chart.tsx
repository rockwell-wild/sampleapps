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
import { colorOf } from "./chart-colors";

const legendText = (v: string) => <span style={{ color: "var(--muted-foreground)" }}>{v}</span>;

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
