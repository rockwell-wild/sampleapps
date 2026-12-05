import { describe, expect, it } from "vitest";
import { sourceMeta } from "@/lib/reports/catalog";
import { runReport } from "@/lib/reports/engine";
import { compactResult, compactSpecSchema, resultFacts, specToDef } from "@/lib/reports/spec";
import { validateReport } from "@/lib/reports/validate";
import type { Row } from "@/lib/reports/types";

const meta = sourceMeta("orders")!;
const rows: Row[] = [
  {
    account: "A",
    industry: "Software",
    status: "Closed won",
    created: "2026-01-05",
    net: 100_000,
    list: 120_000,
    cost: 40_000,
  },
  {
    account: "B",
    industry: "Energy",
    status: "Closed won",
    created: "2026-04-05",
    net: 50_000,
    list: 50_000,
    cost: 20_000,
  },
  {
    account: "B",
    industry: "Energy",
    status: "Draft",
    created: "2026-04-06",
    net: 9_000,
    list: 9_000,
    cost: 3_000,
  },
];
const parse = (o: unknown) => compactSpecSchema.parse(o);

describe("compact report spec", () => {
  it("picks the format from what is asked for", () => {
    const base = { name: "r", source: "orders" };
    expect(specToDef(parse(base), meta).format).toBe("tabular");
    expect(specToDef(parse({ ...base, groupBy: ["industry"] }), meta).format).toBe("summary");
    expect(
      specToDef(parse({ ...base, groupBy: ["industry"], columnsBy: "created:quarter" }), meta)
        .format,
    ).toBe("matrix");
  });
  it("buckets a date group and charts it as columns", () => {
    const d = specToDef(parse({ name: "r", source: "orders", groupBy: ["created:quarter"] }), meta);
    expect(d.groups).toEqual([{ field: "created", bucket: "quarter" }]);
    expect(d.chart.type).toBe("column");
    expect(
      specToDef(parse({ name: "r", source: "orders", groupBy: ["industry"] }), meta).chart.type,
    ).toBe("bar");
  });
  it("produces definitions the validator accepts, and flags the ones it should not", () => {
    const ok = specToDef(
      parse({
        name: "r",
        source: "orders",
        groupBy: ["industry"],
        measures: [{ fn: "sum", field: "net" }],
      }),
      meta,
    );
    expect(validateReport(ok, meta)).toBeNull();
    const bad = specToDef(parse({ name: "r", source: "orders", groupBy: ["net"] }), meta);
    expect(validateReport(bad, meta)).toMatch(/cannot be grouped/);
  });
  it("refuses unknown keys, so a model cannot smuggle fields in", () => {
    expect(() => parse({ name: "r", source: "orders", folder: "x" })).toThrow();
  });
  it("gives a model a small, formatted result and cleans labels", () => {
    const d = specToDef(
      parse({
        name: "r",
        source: "orders",
        groupBy: ["industry"],
        measures: [{ fn: "sum", field: "net" }],
        filters: [{ field: "status", op: "eq", value: "Closed won" }],
      }),
      meta,
    );
    const r = runReport(d, meta, rows, "2026-05-01");
    const out = compactResult(r, (s) => s.toUpperCase()) as {
      records: number;
      groups: { label: string }[];
      total: Record<string, string>;
    };
    expect(out.records).toBe(2);
    expect(out.groups.map((g) => g.label)).toEqual(["SOFTWARE", "ENERGY"]);
    expect(Object.values(out.total)[0]).toBe("$1,500.00");
    expect(resultFacts(r)[1]).toBe("Software: $1,000.00");
  });
});
