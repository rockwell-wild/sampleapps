import { describe, expect, it } from "vitest";
import {
  canEdit,
  cellValue,
  toggleIn,
  withDiscount,
  ALL_COLS,
  HEADER_H,
  ROW_H,
  type Col,
} from "@/components/q2c/sheet/columns";
import {
  isArranged,
  sheetCsv,
  sheetLayout,
  sheetRows,
  sheetStats,
  sheetSubtotals,
  type Sort,
} from "@/components/q2c/sheet/layout";
import { parsePaste } from "@/components/q2c/sheet/paste";
import type { Order, OrderLine } from "@/lib/orders/types";

/** Just the fields the sheet's pure parts read. */
function line(
  id: string,
  productId: string,
  over: Partial<OrderLine> & { net?: number; cost?: number; list?: number } = {},
): OrderLine {
  const { net = 10_000, cost = 4_000, list = 12_000, ...rest } = over;
  return {
    id,
    productId,
    productName: productId,
    sku: productId.toUpperCase(),
    qty: 1,
    termMonths: 12,
    pricing: {
      grossListMinor: list,
      netTotalMinor: net,
      costTotalMinor: cost,
      rebateMinor: 0,
      marginBps: net ? Math.round(((net - cost) / net) * 10_000) : null,
    },
    ...rest,
  } as unknown as OrderLine;
}
const orderOf = (lines: OrderLine[]) => ({ id: "ord_1", lines }) as unknown as Order;
const ASC: Sort = { key: "n", dir: "asc" };
const col = (id: string) => ALL_COLS.find((c) => c.id === id) as Col;

describe("parsePaste", () => {
  it("reads SKU, quantity and term, skips a header row, and defaults one-time terms to 0", () => {
    const r = parsePaste("sku,qty,term\nPC-ANL, 120, 24\nhw-gw\t4");
    expect(r.errors).toEqual([]);
    expect(r.rows).toEqual([
      { productId: "pinecrest-analytics", qty: 120, termMonths: 24 },
      { productId: "gateway-hub", qty: 4, termMonths: 0 },
    ]);
  });

  it("uses the product's default term when the term is left out", () => {
    const r = parsePaste("PC-ANL;5");
    expect(r.rows[0]?.termMonths).toBeGreaterThan(0);
  });

  it("reports each bad row by number", () => {
    const r = parsePaste("PC-ANL, 1, 12\nNOPE, 1\nPC-ANL, 1.5\nPC-ANL, 2, 6.5");
    expect(r.errors).toEqual([
      'Row 2: unknown SKU "NOPE"',
      "Row 3: quantity must be a whole number",
      "Row 4: term must be whole months",
    ]);
  });
});

describe("rows and layout", () => {
  const a = line("a", "pinecrest-analytics", { net: 300, cost: 100 });
  const b = line("b", "gateway-hub", { net: 100, cost: 200, group: "Kit" } as Partial<OrderLine>);
  const c = line("c", "fernvale-platform", {
    net: 200,
    cost: 100,
    group: "Kit",
  } as Partial<OrderLine>);
  const o = orderOf([a, b, c]);

  it("is arranged only unsorted, unfiltered and in ascending line order", () => {
    expect(isArranged(ASC, "all", "  ")).toBe(true);
    expect(isArranged({ key: "net", dir: "asc" }, "all", "")).toBe(false);
    expect(isArranged(ASC, "cost", "")).toBe(false);
    expect(isArranged(ASC, "all", "x")).toBe(false);
  });

  it("filters by text and flag, sorts stably, and keeps the line number", () => {
    const none = new Set<string>();
    expect(sheetRows(o, "gateway", "all", ASC, false, none).map((r) => r.n)).toEqual([2]);
    expect(sheetRows(o, "", "cost", ASC, false, none).map((r) => r.line.id)).toEqual(["b"]);
    const byNet = sheetRows(o, "", "all", { key: "net", dir: "desc" }, false, none);
    expect(byNet.map((r) => r.line.id)).toEqual(["a", "c", "b"]);
  });

  it("hides folded group members only while arranged", () => {
    const folded = new Set(["Kit"]);
    expect(sheetRows(o, "", "all", ASC, true, folded).map((r) => r.line.id)).toEqual(["a"]);
    expect(sheetRows(o, "", "all", ASC, false, folded)).toHaveLength(3);
  });

  it("puts one header above each group run and sums its members", () => {
    const rows = sheetRows(o, "", "all", ASC, true, new Set());
    const l = sheetLayout(o, rows, true, new Set(), new Set());
    expect(l.items.map((i) => i.kind)).toEqual(["line", "header", "line", "line"]);
    const head = l.items[1];
    expect(head).toMatchObject({ group: "Kit", count: 2, net: 300, memberIds: ["b", "c"] });
    expect(l.rowTop).toEqual([0, ROW_H + HEADER_H, 2 * ROW_H + HEADER_H]);
    expect(l.height).toBe(3 * ROW_H + HEADER_H);
  });

  it("keeps a folded group's header and drops its lines", () => {
    const folded = new Set(["Kit"]);
    const rows = sheetRows(o, "", "all", ASC, true, folded);
    const l = sheetLayout(o, rows, true, folded, new Set());
    expect(l.items.map((i) => i.kind)).toEqual(["line", "header"]);
    expect(l.items[1]).toMatchObject({ collapsed: true, count: 2 });
  });

  it("draws no headers when sorted or filtered", () => {
    const rows = sheetRows(o, "", "all", { key: "net", dir: "asc" }, false, new Set());
    const l = sheetLayout(o, rows, false, new Set(), new Set());
    expect(l.items.every((i) => i.kind === "line")).toBe(true);
  });
});

describe("totals", () => {
  const lines = [
    line("a", "pinecrest-analytics", { net: 300, cost: 100, list: 400 }),
    line("b", "gateway-hub", { net: 100, cost: 200, list: 100 }),
  ];

  it("counts lines below cost", () => {
    expect(sheetStats(lines)).toMatchObject({ count: 2, list: 500, net: 400, below: 1 });
  });

  it("puts the grand total first, then categories by name", () => {
    const s = sheetSubtotals(lines);
    expect(s.map((g) => [g.key, g.count, g.net])).toEqual([
      ["all", 2, 400],
      ["Hardware", 1, 100],
      ["Software", 1, 300],
    ]);
  });
});

describe("cells", () => {
  const l = line("a", "pinecrest-analytics", {
    adjust: { discountBps: 1250, discountReason: "Volume", upliftAnnualBps: 300 },
  } as Partial<OrderLine>);

  it("sets, replaces and clears the flat discount and keeps other adjustments", () => {
    expect(withDiscount(l, 5)).toEqual({
      discountBps: 500,
      discountReason: "Volume",
      upliftAnnualBps: 300,
    });
    expect(withDiscount(l, 0)).toEqual({ upliftAnnualBps: 300 });
    expect(withDiscount(line("b", "gateway-hub"), 0)).toBeNull();
  });

  it("allows edits only where the line supports them and the order is open", () => {
    const oneTime = line("b", "gateway-hub", { termMonths: 0 });
    expect(canEdit(col("qty"), l, false)).toBe(true);
    expect(canEdit(col("qty"), l, true)).toBe(false);
    expect(canEdit(col("term"), oneTime, false)).toBe(false);
    expect(canEdit(col("billing"), l, false)).toBe(false);
    expect(canEdit(col("billing"), { ...l, termMonths: 24 }, false)).toBe(true);
    expect(canEdit(col("net"), l, false)).toBe(false);
  });

  it("starts editing from the stored value", () => {
    expect(cellValue(l, col("disc"))).toBe("12.5");
    expect(cellValue(l, col("qty"))).toBe("1");
    expect(cellValue(line("b", "gateway-hub"), col("disc"))).toBe("");
  });

  it("toggles set members without mutating the input", () => {
    const s = new Set(["x"]);
    expect([...toggleIn(s, "y")]).toEqual(["x", "y"]);
    expect([...toggleIn(s, "x")]).toEqual([]);
    expect([...s]).toEqual(["x"]);
  });
});

describe("sheetCsv", () => {
  it("exports the shown rows in major units with their line numbers", () => {
    const l = line("a", "pinecrest-analytics", {
      net: 12_345,
      list: 20_000,
      qty: 3,
      adjust: { discountBps: 1000 },
    } as Partial<OrderLine>);
    const csv = sheetCsv([{ line: l, n: 7 }], "USD");
    const [head, row] = csv.trim().split(/\r?\n/);
    expect(head).toContain("List (USD)");
    expect(row).toContain("7,PINECREST-ANALYTICS,pinecrest-analytics,3,12,200,10,123.45");
  });

  it("exports yen as whole yen, since JPY has no minor units", () => {
    const l = line("a", "pinecrest-analytics", { net: 54_000, list: 60_000, qty: 2 });
    const csv = sheetCsv([{ line: l, n: 1 }], "JPY");
    const [head, row] = csv.trim().split(/\r?\n/);
    expect(head).toContain("Net (JPY)");
    expect(row).toContain("1,PINECREST-ANALYTICS,pinecrest-analytics,2,12,60000,0,54000");
  });
});
