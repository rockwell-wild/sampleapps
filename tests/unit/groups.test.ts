import { describe, expect, it } from "vitest";
import {
  groupLines,
  groupOf,
  moveLine,
  optionRows,
  shiftLine,
  ungroupLines,
} from "@/lib/orders/groups";
import type { OrderLine } from "@/lib/orders/types";

const line = (id: string, group?: string, extra: Partial<OrderLine> = {}): OrderLine =>
  ({ id, productId: "altis-desk", group, ...extra }) as OrderLine;
const L = [line("a"), line("b", "G"), line("c", "G"), line("d")];
const ids = (x: { order: string[] }) => x.order.join("");

describe("moveLine", () => {
  it("drops before or after a line and adopts its group", () => {
    const m = moveLine(L, "a", "c", "after");
    expect(ids(m)).toBe("bcad");
    expect(m.groups).toEqual({ a: "G" });
    expect(ids(moveLine(L, "d", "b", "before"))).toBe("adbc");
  });
  it("dropping at the end leaves the line ungrouped", () => {
    const m = moveLine(L, "b", null, "after");
    expect(ids(m)).toBe("acdb");
    expect(m.groups).toEqual({ b: null });
  });
  it("is a permutation of the same ids", () => {
    const m = moveLine(L, "c", "a", "before");
    expect([...m.order].sort()).toEqual(["a", "b", "c", "d"]);
  });
});

describe("shiftLine", () => {
  it("swaps with the neighbour and refuses to go past the ends", () => {
    expect(ids(shiftLine(L, "d", -1)!)).toBe("abdc");
    expect(shiftLine(L, "a", -1)).toBeNull();
    expect(shiftLine(L, "d", 1)).toBeNull();
  });
  it("stays in its group inside the group, and joins the neighbour group across the edge", () => {
    expect(shiftLine(L, "b", 1)!.groups).toEqual({});
    expect(shiftLine(L, "d", -1)!.groups).toEqual({ d: "G" });
  });
});

describe("groupLines / ungroupLines", () => {
  it("gathers the picked lines together at the first one's place", () => {
    const g = groupLines(L, new Set(["a", "d"]), "Kit");
    expect(ids(g)).toBe("adbc");
    expect(g.groups).toEqual({ a: "Kit", d: "Kit" });
  });
  it("reusing a name joins that group after its last member", () => {
    const g = groupLines(L, new Set(["a"]), "G");
    expect(ids(g)).toBe("bcad");
    expect(g.groups).toEqual({ a: "G" });
  });
  it("ungroups without moving anything", () => {
    const u = ungroupLines(L, new Set(["b"]));
    expect(ids(u)).toBe("abcd");
    expect(u.groups).toEqual({ b: null });
  });
});

describe("groupOf / optionRows", () => {
  it("reads the explicit group only", () => {
    expect(groupOf(line("x", "Kit"))).toBe("Kit");
    expect(groupOf(line("x"))).toBeNull();
  });
  it("shows chosen options by their labels", () => {
    const rows = optionRows(
      line("x", undefined, { selection: { top: ["walnut"], size: ["w180"] } }),
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.attribute && r.values.every((v) => v && !/^w?\d+$/.test(v)))).toBe(
      true,
    );
  });
  it("is empty for a plain product", () => {
    expect(optionRows(line("x", undefined, { productId: "nope" }))).toEqual([]);
  });
});
