import { describe, expect, it } from "vitest";
import * as ops from "@/lib/family/ops";
import { sampleTree } from "@/lib/family/sample";
import { buildGraph } from "@/lib/family/graph";
import { treeSchema, emptyTree } from "@/lib/family/types";
import { validateTree } from "@/lib/family/validate";

function seeded() {
  let t = emptyTree();
  const ids: string[] = [];
  for (const g of ["A", "B", "C", "D"]) {
    const r = ops.addPerson(t, { given: g });
    t = r.tree;
    ids.push(r.id);
  }
  return { t, ids: ids as [string, string, string, string] };
}

describe("ops", () => {
  it("add, update and delete keep the tree schema-valid and clear the sample flag", () => {
    const s = sampleTree();
    const { tree, id } = ops.addPerson(s, { given: "Zed" });
    expect(tree.sample).toBe(false);
    expect(s.sample).toBe(true); // input not mutated
    expect(treeSchema.safeParse(tree).success).toBe(true);
    const upd = ops.updatePerson(tree, id, { surname: "Q", birth: { date: "1990", place: "X" } });
    expect(upd.people[id]).toMatchObject({ given: "Zed", surname: "Q", birth: { date: "1990" } });
    const del = ops.deletePerson(upd, id);
    expect(del.people[id]).toBeUndefined();
  });
  it("delete removes every link and drops empty families", () => {
    const { t, ids } = seeded();
    let x = ops.addChild(t, ids[0], ids[2]);
    x = ops.addPartner(x, ids[0], ids[1]);
    expect(Object.keys(x.families).length).toBe(1); // partner joined the one-parent family
    const del = ops.deletePerson(ops.deletePerson(x, ids[0]), ids[1]);
    expect(Object.keys(del.families).length).toBe(1); // child C remains
    const gone = ops.deletePerson(del, ids[2]);
    expect(Object.keys(gone.families).length).toBe(0);
    expect(treeSchema.safeParse(gone).success).toBe(true);
  });
  it("addChild reuses a matching family and rejects duplicates and self links", () => {
    const { t, ids } = seeded();
    let x = ops.addChild(t, ids[0], ids[2], { otherParentId: ids[1] });
    x = ops.addChild(x, ids[0], ids[3], { otherParentId: ids[1], pedigree: "adopted" });
    expect(Object.keys(x.families).length).toBe(1);
    expect(Object.values(x.families)[0]!.children.map((c) => c.pedigree)).toEqual([
      "birth",
      "adopted",
    ]);
    expect(() => ops.addChild(x, ids[0], ids[2], { otherParentId: ids[1] })).toThrow(/already/);
    expect(() => ops.addChild(x, ids[0], ids[0])).toThrow(/own parent/);
    expect(() => ops.addChild(x, "nobody", ids[0])).toThrow(/no longer exists/);
  });
  it("addParent joins a single-parent family, then starts a new one for a third", () => {
    const { t, ids } = seeded();
    let x = ops.addParent(t, ids[2], ids[0]);
    x = ops.addParent(x, ids[2], ids[1]);
    expect(Object.keys(x.families).length).toBe(1);
    expect(Object.values(x.families)[0]!.partners.sort()).toEqual([ids[0], ids[1]].sort());
    const y = ops.addParent(x, ids[2], ids[3]);
    expect(Object.keys(y.families).length).toBe(2);
    expect(validateTree(y).map((w) => w.code)).toContain("extra_birth_parents");
    expect(() => ops.addParent(x, ids[2], ids[0])).toThrow();
  });
  it("addPartner: a second marriage creates a second family; duplicates are refused", () => {
    const { t, ids } = seeded();
    let x = ops.addPartner(t, ids[0], ids[1], { ended: true });
    x = ops.addPartner(x, ids[0], ids[2]);
    expect(Object.keys(x.families).length).toBe(2);
    expect(buildGraph(x).partners.get(ids[0])!.length).toBe(2);
    expect(() => ops.addPartner(x, ids[0], ids[1])).toThrow(/already partners/);
    expect(() => ops.addPartner(x, ids[0], ids[0])).toThrow(/own partner/);
  });
  it("addSibling uses the person's families, or makes a parentless family", () => {
    const { t, ids } = seeded();
    let x = ops.addSibling(t, ids[0], ids[1]);
    expect(Object.values(x.families)[0]!.partners).toEqual([]);
    expect(() => ops.addSibling(x, ids[0], ids[1])).toThrow(/already siblings/);
    x = ops.addChild(x, ids[2], ids[0]);
    x = ops.addSibling(x, ids[0], ids[3]);
    const fams = Object.values(x.families).filter((f) =>
      f.children.some((c) => c.personId === ids[3]),
    );
    expect(fams.length).toBe(2);
  });
  it("allows implausible links (warnings are separate) and respects limits", () => {
    const { t, ids } = seeded();
    let x = ops.updatePerson(t, ids[0], { birth: { date: "2000", place: "" } });
    x = ops.updatePerson(x, ids[1], { birth: { date: "1990", place: "" } });
    x = ops.addChild(x, ids[0], ids[1]);
    expect(validateTree(x).map((w) => w.code)).toContain("child_before_parent");
    const big = emptyTree();
    for (let i = 0; i < 1000; i++)
      big.people[`p${i}`] = { ...seeded().t.people[ids[0]]!, id: `p${i}` };
    expect(() => ops.addPerson(big)).toThrow(/up to 1000/);
  });
  it("cycles can be created and are reported, not thrown", () => {
    const { t, ids } = seeded();
    let x = ops.addChild(t, ids[0], ids[1]);
    x = ops.addChild(x, ids[1], ids[0]);
    expect(validateTree(x).map((w) => w.code)).toContain("cycle");
  });
  it("link removal and family edits", () => {
    const { t, ids } = seeded();
    let x = ops.addChild(t, ids[0], ids[1]);
    const fid = Object.keys(x.families)[0]!;
    x = ops.setChildPedigree(x, fid, ids[1], "foster");
    expect(x.families[fid]!.children[0]!.pedigree).toBe("foster");
    x = ops.updateFamily(x, fid, { ended: true, kind: "partner" });
    expect(x.families[fid]).toMatchObject({ ended: true, kind: "partner" });
    x = ops.removeChildLink(x, fid, ids[1]);
    expect(x.families[fid]!.children).toEqual([]);
    x = ops.removePartnerLink(x, fid, ids[0]);
    expect(x.families[fid]).toBeUndefined();
  });
});
