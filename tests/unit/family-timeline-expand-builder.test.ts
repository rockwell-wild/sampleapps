import { describe, expect, it } from "vitest";
import { applyRelation, previewRelation } from "@/lib/family/builder";
import { collapseAllIds, collapseBeyond, generationsBelow } from "@/lib/family/expand";
import { buildGraph } from "@/lib/family/graph";
import { layoutTree } from "@/lib/family/layout";
import * as ops from "@/lib/family/ops";
import { sampleTree, SAMPLE_FOCUS_ID } from "@/lib/family/sample";
import { buildTimeline } from "@/lib/family/timeline";
import { emptyTree, treeSchema, type TreeData } from "@/lib/family/types";

function chain() {
  // G1 -> G2 -> G3 -> G4, plus an unrelated person
  let t: TreeData = emptyTree();
  const ids: string[] = [];
  for (const [g, y] of [
    ["G1", "1900"],
    ["G2", "about 1930"],
    ["G3", "1960"],
    ["G4", ""],
    ["Solo", ""],
  ] as const) {
    const r = ops.addPerson(t, { given: g, birth: { date: y, place: "" } });
    t = r.tree;
    ids.push(r.id);
  }
  for (let i = 0; i < 3; i++) t = ops.addChild(t, ids[i]!, ids[i + 1]!);
  return { t, ids };
}

describe("expand and collapse by generation", () => {
  it("counts generations below a person", () => {
    const { t, ids } = chain();
    const g = buildGraph(t);
    expect(generationsBelow(g, ids[0]!)).toBe(3);
    expect(generationsBelow(g, ids[4]!)).toBe(0);
  });
  it("collapseBeyond leaves exactly N generations visible", () => {
    const { t, ids } = chain();
    const g = buildGraph(t);
    const shown = (n: number) =>
      layoutTree(
        t,
        { rootId: ids[0]!, mode: "descendants", collapsed: new Set(collapseBeyond(g, ids[0]!, n)) },
        g,
      ).nodes.length;
    expect(shown(0)).toBe(1);
    expect(shown(1)).toBe(2);
    expect(shown(2)).toBe(3);
    expect(shown(3)).toBe(4);
  });
  it("collapse all folds everything below the root, expand all (empty set) shows it again", () => {
    const { t, ids } = chain();
    const g = buildGraph(t);
    const n = (collapsed: string[]) =>
      layoutTree(t, { rootId: ids[0]!, mode: "descendants", collapsed: new Set(collapsed) }, g)
        .nodes.length;
    expect(n(collapseAllIds(g))).toBe(1);
    expect(n([])).toBe(4);
  });
  it("works on the sample family", () => {
    const t = sampleTree();
    const g = buildGraph(t);
    expect(generationsBelow(g, SAMPLE_FOCUS_ID)).toBeGreaterThanOrEqual(0);
    expect(collapseAllIds(g).length).toBeGreaterThan(0);
  });
});

describe("timeline", () => {
  it("reads years from free text, marks approximate ones and sorts", () => {
    const { t } = chain();
    const tl = buildTimeline(t);
    expect(tl.events.map((e) => e.year)).toEqual([1900, 1930, 1960]);
    expect(tl.events[1]).toMatchObject({ approx: true, kind: "birth" });
    expect(tl.undated).toBe(2);
    expect(tl.bars).toHaveLength(3);
    expect(tl.bars.every((b) => b.open)).toBe(true); // no death years
    expect(tl.minYear).toBe(1900);
  });
  it("filters by people and by event kind, and includes marriages", () => {
    const c = chain();
    const ids = c.ids;
    let t = c.t;
    t = ops.addPartner(t, ids[0]!, ids[4]!);
    const fam = Object.values(t.families).find((f) => f.partners.length === 2)!;
    t = ops.updateFamily(t, fam.id, { marriage: { date: "1925", place: "Nowhere" } });
    const all = buildTimeline(t);
    expect(all.events.some((e) => e.kind === "marriage" && e.year === 1925)).toBe(true);
    const onlyMarriage = buildTimeline(t, { kinds: new Set(["marriage"]) });
    expect(onlyMarriage.events.map((e) => e.kind)).toEqual(["marriage"]);
    const one = buildTimeline(t, { personIds: new Set([ids[1]!]) });
    expect(one.events.map((e) => e.year)).toEqual([1930]);
  });
  it("is empty and safe for an empty tree", () => {
    const tl = buildTimeline(emptyTree());
    expect(tl).toMatchObject({ events: [], bars: [], undated: 0 });
  });
});

describe("relationship builder", () => {
  const input = (a: string, b: string, relation: any) => ({
    a,
    b,
    relation,
    pedigree: "birth" as const,
    partnerKind: "married" as const,
  });
  it("previews in plain language and applies parent, child, partner and sibling links", () => {
    const { t, ids } = chain();
    const [g1, , , , solo] = ids as [string, string, string, string, string];
    expect(previewRelation(t, input(solo, g1, "parent")).sentence).toBe(
      "Solo will be recorded as the parent of G1.",
    );
    let next = applyRelation(t, input(solo, g1, "parent"));
    expect(treeSchema.safeParse(next).success).toBe(true);
    expect(
      buildGraph(next)
        .parents.get(g1)!
        .map((p) => p.id),
    ).toContain(solo);
    next = applyRelation(t, input(solo, g1, "partner"));
    expect(buildGraph(next).partners.get(g1)![0]!.id).toBe(solo);
    next = applyRelation(t, input(solo, g1, "child"));
    expect(
      buildGraph(next)
        .children.get(g1)!
        .map((c) => c.id),
    ).toContain(solo);
    next = applyRelation(t, input(solo, ids[2]!, "sibling"));
    expect(buildGraph(next).parents.get(solo)!.length).toBeGreaterThan(0);
  });
  it("refuses loops, self links and duplicates without changing the tree", () => {
    const { t, ids } = chain();
    const [g1, g2, g3] = ids as [string, string, string];
    expect(previewRelation(t, input(g1, g1, "parent")).problem).toMatch(/different/);
    // G3 as parent of G1 would loop (G1 is an ancestor of G3)
    expect(previewRelation(t, input(g3, g1, "parent")).problem).toMatch(/loop/);
    expect(previewRelation(t, input(g1, g3, "child")).problem).toMatch(/loop/);
    expect(previewRelation(t, input(g1, g3, "partner")).problem).toMatch(/ancestor/);
    expect(() => applyRelation(t, input(g3, g1, "parent"))).toThrow(ops.OpError);
    expect(() => applyRelation(t, input(g1, g2, "parent"))).toThrow(ops.OpError); // already a parent
  });
});
