import { describe, expect, it } from "vitest";
import {
  MAX_SAVED_VIEWS,
  cleanFacets,
  cleanGroup,
  facetColumns,
  groupRows,
  nextSort,
  openSavedView,
  restoreSavedViews,
  restoreView,
  shownValue,
  visibleRows,
  type ListColumn,
  type View,
} from "@/lib/list/view";

interface Row {
  id: string;
  name: string;
  stage: string;
  amount: number;
  created: string;
}
const rows: Row[] = [
  { id: "r1", name: "Item 10", stage: "won", amount: 300, created: "2026-01-02" },
  { id: "r2", name: "Item 9", stage: "open", amount: 100, created: "2026-01-03" },
  { id: "r3", name: "Item 11", stage: "", amount: 200, created: "2026-01-04" },
];
const columns: ListColumn<Row>[] = [
  { id: "name", sort: (r) => r.name },
  { id: "stage", sort: (r) => r.stage },
  { id: "amount", sort: (r) => r.amount, optional: true },
  { id: "created", sort: (r) => r.created },
  { id: "actions" },
];
const base: View = {
  sort: null,
  filter: "",
  density: "comfortable",
  hidden: ["amount"],
  group: null,
  facets: {},
};

describe("remembered views", () => {
  it("restores a stored view and drops columns that no longer exist", () => {
    const raw = JSON.stringify({
      sort: { id: "amount", dir: "desc" },
      filter: "x",
      density: "compact",
      hidden: ["amount", "gone"],
      group: "stage",
      facets: { stage: "won", gone: "y", actions: "z" },
    });
    expect(restoreView(raw, base, columns)).toEqual({
      sort: { id: "amount", dir: "desc" },
      filter: "x",
      density: "compact",
      hidden: ["amount"],
      group: "stage",
      facets: { stage: "won" },
    });
  });

  it("falls back to the defaults for missing, corrupt or unsortable input", () => {
    expect(restoreView(null, base, columns)).toBe(base);
    expect(restoreView("{nope", base, columns)).toBe(base);
    expect(restoreView("null", base, columns)).toBe(base);
    const v = restoreView(JSON.stringify({ sort: { id: "actions", dir: "asc" } }), base, columns);
    expect(v.sort).toBeNull();
    expect(v.hidden).toEqual(["amount"]);
  });

  it("keeps only well-formed saved views, at most the limit", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ ...base, id: `v${i}`, name: `V${i}` }));
    expect(restoreSavedViews(JSON.stringify(many))).toHaveLength(MAX_SAVED_VIEWS);
    expect(restoreSavedViews(JSON.stringify([{ id: 1 }, null, { id: "a", name: "A" }]))).toEqual([
      { id: "a", name: "A" },
    ]);
    expect(restoreSavedViews("{")).toEqual([]);
    expect(restoreSavedViews(null)).toEqual([]);
  });

  it("opens a saved view against today's columns", () => {
    const opened = openSavedView(
      {
        ...base,
        id: "v1",
        name: "Won",
        query: "item",
        sort: { id: "gone", dir: "asc" },
        hidden: ["gone", "created"],
        facets: { stage: "won" },
      },
      columns,
    );
    expect(opened.query).toBe("item");
    expect(opened.view).toEqual({ ...base, hidden: ["created"], facets: { stage: "won" } });
  });

  it("only groups and filters by columns with a value", () => {
    expect(cleanGroup("stage", columns)).toBe("stage");
    expect(cleanGroup("actions", columns)).toBeNull();
    expect(cleanGroup(3, columns)).toBeNull();
    expect(cleanFacets({ stage: "won", amount: 3 }, columns)).toEqual({ stage: "won" });
    expect(cleanFacets("x", columns)).toEqual({});
  });
});

describe("rows", () => {
  it("cycles a header's sort: ascending, descending, off", () => {
    expect(nextSort(null, "name")).toEqual({ id: "name", dir: "asc" });
    expect(nextSort({ id: "name", dir: "asc" }, "name")).toEqual({ id: "name", dir: "desc" });
    expect(nextSort({ id: "name", dir: "desc" }, "name")).toBeNull();
    expect(nextSort({ id: "name", dir: "desc" }, "stage")).toEqual({ id: "stage", dir: "asc" });
  });

  it("sorts numbers numerically and text by locale", () => {
    const byAmount = visibleRows(
      rows,
      "",
      { ...base, sort: { id: "amount", dir: "desc" } },
      columns,
    );
    expect(byAmount.map((r) => r.id)).toEqual(["r1", "r3", "r2"]);
    const byName = visibleRows(rows, "", { ...base, sort: { id: "name", dir: "asc" } }, columns);
    expect(byName.map((r) => r.name)).toEqual(["Item 10", "Item 11", "Item 9"]);
  });

  it("combines the status filter, value filters and search", () => {
    const filter = { get: (r: Row) => (r.amount > 150 ? "big" : "small") };
    expect(visibleRows(rows, "", { ...base, filter: "big" }, columns, filter)).toHaveLength(2);
    const v = { ...base, filter: "big", facets: { stage: "won" } };
    expect(visibleRows(rows, "", v, columns, filter).map((r) => r.id)).toEqual(["r1"]);
    expect(visibleRows(rows, " ITEM 9 ", base, columns).map((r) => r.id)).toEqual(["r2"]);
  });

  it("offers filters for short value lists, not the name column or dates", () => {
    const f = facetColumns(rows, columns);
    expect(f.map((x) => x.col.id)).toEqual(["stage", "amount"]);
    expect(f[0]?.values).toEqual(["", "open", "won"]);
  });

  it("skips columns whose every value differs once the list is long", () => {
    const long = Array.from({ length: 9 }, (_, i) => ({ ...rows[0]!, id: `x${i}`, amount: i }));
    expect(facetColumns(long, columns).map((x) => x.col.id)).toEqual(["stage"]);
  });

  it("groups rows by value in natural order and labels the empty value", () => {
    const g = groupRows(rows, columns[1]!);
    expect(g.map(([k, rs]) => [k, rs.length])).toEqual([
      ["", 1],
      ["open", 1],
      ["won", 1],
    ]);
    expect(shownValue("")).toBe("None");
    expect(shownValue("won")).toBe("Won");
  });
});
