import { describe, expect, it } from "vitest";
import { sourceMeta, buildRows, EMPTY_DATA } from "@/lib/reports/catalog";
import { drillFilters, rangeBounds, runReport } from "@/lib/reports/engine";
import { STANDARD_DASHBOARDS, STANDARD_REPORTS } from "@/lib/reports/standard";
import { validateDashboard, validateReport } from "@/lib/reports/validate";
import type { ReportDef, Row } from "@/lib/reports/types";

const meta = sourceMeta("orders")!;
const base: ReportDef = {
  name: "t",
  description: "",
  folder: "",
  source: "orders",
  format: "summary",
  columns: [],
  filters: [],
  logic: "all",
  dateField: null,
  range: "all",
  groups: [{ field: "status" }],
  colGroup: null,
  measures: [{ fn: "count" }],
  detail: false,
  sort: null,
  limit: 25,
  chart: { type: "bar", measure: 0 },
};
const order = (o: Partial<Row>): Row => ({
  number: "ORD-1",
  account: "Acme",
  industry: "Software",
  status: "Draft",
  created: "2026-02-10",
  lines: 1,
  list: 10_000,
  net: 8_000,
  cost: 4_000,
  discount: 2000,
  margin: 5000,
  ...o,
});
const rows: Row[] = [
  order({ number: "A", status: "Closed won", net: 100_000, list: 125_000, created: "2026-01-05" }),
  order({
    number: "B",
    status: "Closed won",
    net: 50_000,
    list: 50_000,
    account: "Beta",
    created: "2026-02-20",
  }),
  order({
    number: "C",
    status: "Draft",
    net: 30_000,
    list: 40_000,
    account: "Beta",
    created: "2026-04-01",
  }),
  order({ number: "D", status: "Needs approval", net: 5_000, list: 9_000, industry: "Energy" }),
];
const run = (over: Partial<ReportDef>) => runReport({ ...base, ...over }, meta, rows, "2026-04-15");

describe("report engine", () => {
  it("groups, counts and orders stages by the pipeline, not by size", () => {
    const r = run({ measures: [{ fn: "count" }, { fn: "sum", field: "net" }] });
    expect(r.groups.map((g) => g.label)).toEqual(["Draft", "Needs approval", "Closed won"]);
    expect(r.groups.at(-1)!.values).toEqual([2, 150_000]);
    expect(r.total.values).toEqual([4, 185_000]);
  });

  it("weights discount and margin by value, not by row", () => {
    const r = run({
      groups: [],
      format: "tabular",
      measures: [{ fn: "wdisc" }, { fn: "wmargin" }],
    });
    // list 224k, net 185k
    expect(r.total.values[0]).toBe(Math.round((39_000 / 224_000) * 10_000));
    expect(r.total.values[1]).toBe(Math.round(((185_000 - 16_000) / 185_000) * 10_000));
  });

  it("filters with all or any, and ignores a filter on a field that is gone", () => {
    const f = [
      { field: "status", op: "eq" as const, value: "closed won" },
      { field: "account", op: "eq" as const, value: "Beta" },
    ];
    expect(run({ filters: f }).matched).toBe(1);
    expect(run({ filters: f, logic: "any" }).matched).toBe(3);
    expect(run({ filters: [{ field: "nope", op: "eq", value: "x" }] }).matched).toBe(4);
  });

  it("reads money filters in dollars and percent filters in percent", () => {
    expect(run({ filters: [{ field: "net", op: "gte", value: "300" }] }).matched).toBe(3);
    expect(run({ filters: [{ field: "discount", op: "gt", value: "20" }] }).matched).toBe(0);
    expect(run({ filters: [{ field: "discount", op: "gte", value: "20" }] }).matched).toBe(4);
    expect(
      run({
        filters: [{ field: "created", op: "between", value: "2026-02-01", value2: "2026-03-01" }],
      }).matched,
    ).toBe(2);
  });

  it("applies a date range relative to today, and a dashboard range over it", () => {
    expect(rangeBounds("this_quarter", "2026-04-15")).toEqual(["2026-04-01", "2026-06-30"]);
    expect(rangeBounds("last_quarter", "2026-01-10")).toEqual(["2025-10-01", "2025-12-31"]);
    expect(rangeBounds("last_month", "2026-01-10")).toEqual(["2025-12-01", "2025-12-31"]);
    expect(rangeBounds("this_week", "2026-04-15")).toEqual(["2026-04-12", "2026-04-18"]);
    expect(run({ dateField: "created", range: "this_quarter" }).matched).toBe(1);
    expect(
      runReport({ ...base, dateField: "created" }, meta, rows, "2026-04-15", { range: "this_year" })
        .matched,
    ).toBe(4);
  });

  it("buckets dates and keeps them in time order", () => {
    const r = run({ groups: [{ field: "created", bucket: "month" }] });
    expect(r.groups.map((g) => g.key)).toEqual(["2026-01", "2026-02", "2026-04"]);
    expect(r.groups[0]!.label).toBe("Jan 2026");
    expect(
      run({ groups: [{ field: "created", bucket: "quarter" }] }).groups.map((g) => g.label),
    ).toEqual(["Q1 2026", "Q2 2026"]);
  });

  it("nests a second grouping and stacks it in the chart", () => {
    const r = run({ groups: [{ field: "account" }, { field: "status" }] });
    const beta = r.groups.find((g) => g.key === "Beta")!;
    expect(beta.children!.map((c) => c.key).sort()).toEqual(["Closed won", "Draft"]);
    expect(r.chart.series.map((s) => s.name).sort()).toEqual([
      "Closed won",
      "Draft",
      "Needs approval",
    ]);
  });

  it("builds a matrix with row, column and grand totals", () => {
    const r = run({
      format: "matrix",
      groups: [{ field: "account" }],
      colGroup: { field: "status" },
      measures: [{ fn: "sum", field: "net" }],
    });
    const m = r.matrix!;
    expect(m.colLabels).toEqual(["Draft", "Needs approval", "Closed won"]);
    const beta = m.rowLabels.indexOf("Beta");
    expect(m.cells[beta]).toEqual([30_000, null, 50_000]);
    expect(m.rowTotals[beta]).toBe(80_000);
    expect(m.colTotals).toEqual([30_000, 5_000, 150_000]);
    expect(m.grand).toBe(185_000);
  });

  it("sorts groups by a measure and cuts at the limit", () => {
    const r = run({
      groups: [{ field: "account" }],
      measures: [{ fn: "sum", field: "net" }],
      sort: { by: "m0", dir: "asc" },
      limit: 1,
    });
    expect(r.groups.map((g) => g.key)).toEqual(["Beta"]);
    expect(r.truncated).toBe(true);
    expect(r.total.values[0]).toBe(185_000);
  });

  it("returns sorted, limited rows for a tabular report", () => {
    const r = run({ format: "tabular", sort: { by: "net", dir: "desc" }, limit: 2 });
    expect(r.rows.map((x) => x.number)).toEqual(["A", "B"]);
    expect(r.truncated).toBe(true);
  });

  it("drills into a group", () => {
    expect(drillFilters(base, "Draft", meta)).toEqual([
      { field: "status", op: "eq", value: "Draft" },
    ]);
    expect(
      drillFilters({ ...base, groups: [{ field: "created", bucket: "month" }] }, "2026-02", meta),
    ).toEqual([{ field: "created", op: "between", value: "2026-02-01", value2: "2026-02-28" }]);
  });
});

describe("report validation", () => {
  it("accepts every standard report and dashboard", () => {
    for (const [id, def] of Object.entries(STANDARD_REPORTS))
      expect([id, validateReport(def, sourceMeta(def.source))]).toEqual([id, null]);
    for (const [id, d] of Object.entries(STANDARD_DASHBOARDS))
      expect([id, validateDashboard(d, (r) => r in STANDARD_REPORTS)]).toEqual([id, null]);
  });
  it("refuses what cannot work", () => {
    const v = (o: Partial<ReportDef>) => validateReport({ ...base, ...o }, meta);
    expect(v({ filters: [{ field: "zip", op: "eq", value: "1" }] })).toMatch(/not a field/);
    expect(v({ filters: [{ field: "net", op: "contains", value: "1" }] })).toMatch(
      /cannot be filtered/,
    );
    expect(v({ groups: [{ field: "net" }] })).toMatch(/cannot be grouped/);
    expect(v({ groups: [] })).toMatch(/group the rows/);
    expect(v({ format: "matrix" })).toMatch(/group the columns/);
    expect(v({ measures: [{ fn: "sum", field: "discount" }] })).toMatch(/cannot be added up/);
    expect(v({ measures: [{ fn: "sum", field: "status" }] })).toMatch(/not a number/);
    expect(v({ measures: [{ fn: "wdisc" }], chart: { type: "bar", measure: 3 } })).toMatch(
      /measure that does not exist/,
    );
    expect(validateReport(base, sourceMeta("contracts"))).toBeNull();
    expect(
      validateReport({ ...base, measures: [{ fn: "wdisc" }] }, sourceMeta("contracts")),
    ).toMatch(/cannot compute/);
    expect(validateReport(base, null)).toMatch(/does not exist/);
  });
  it("builds rows for every source from an empty session", () => {
    for (const id of [
      "orders",
      "lines",
      "contracts",
      "amendments",
      "assets",
      "accounts",
      "obligations",
    ])
      expect(buildRows(id, EMPTY_DATA)).toEqual([]);
  });
});

describe("money in USD (review finding P3-11)", () => {
  // Two EUR lines of 5 cents: each converts to 5 US cents, while their 10 cent sum converts to 11.
  const line = (id: string) => ({
    id,
    productId: "pinecrest-analytics",
    productName: "Pinecrest Analytics",
    sku: "PA",
    qty: 1,
    termMonths: 12,
    pricing: { grossListMinor: 5, netTotalMinor: 5, costTotalMinor: 5 },
  });
  const o = {
    id: "ord_aaaaaaaa",
    number: "ORD-0001",
    accountId: "acc_aaaaaaaa",
    ownerId: "u_mgr",
    currency: "EUR",
    contractId: "ctr_aaaaaaaa",
    createdAt: "2026-01-01T00:00:00.000Z",
    lines: [line("l1"), line("l2")],
  };
  const data = { ...EMPTY_DATA, orders: [o] } as unknown as typeof EMPTY_DATA;
  const net = (id: string) => buildRows(id, data).reduce((a, r) => a + Number(r.net), 0);

  it("the orders report agrees with the lines report to the cent (contracts and accounts use the same helper)", () => {
    expect(net("lines")).toBe(10);
    expect(net("orders")).toBe(10);
    const rows = buildRows("orders", data);
    expect(rows[0]).toMatchObject({ list: 10, net: 10, cost: 10 });
  });
});
