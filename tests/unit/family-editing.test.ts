import { describe, expect, it, vi } from "vitest";
import { previewRelation } from "@/lib/family/builder";
import { candidatesFor, datesIssue, formIssue, relationIssue } from "@/lib/family/eligibility";
import { buildGraph } from "@/lib/family/graph";
import * as ops from "@/lib/family/ops";
import { emptyTree, treeSchema, type TreeData } from "@/lib/family/types";

vi.mock("@/lib/family/storage", () => ({
  loadTree: async () => ({ tree: null, persistent: false }),
  saveTree: async () => true,
  clearAllStoredData: async () => {},
}));

/** People by name with birth and death years ("" for unknown). */
function tree(people: Record<string, [string, string?]>) {
  let t = emptyTree();
  const id: Record<string, string> = {};
  for (const [given, [birth, death = ""]] of Object.entries(people)) {
    const r = ops.addPerson(t, {
      given,
      surname: "Example",
      birth: { date: birth, place: "" },
      death: { date: death, place: "" },
    });
    t = r.tree;
    id[given] = r.id;
  }
  return { t, id };
}

const parentsOf = (t: TreeData, who: string) =>
  (buildGraph(t).parents.get(who) ?? []).map((p) => p.id).sort();
const partnersOf = (t: TreeData, who: string) =>
  (buildGraph(t).partners.get(who) ?? []).map((p) => p.id);

describe("which relatives can be added", () => {
  const { t, id } = tree({
    Ada: ["1920", "1990"],
    Bram: ["1950"],
    Cleo: ["1980"],
    Dov: ["about 1945"],
    Eli: ["1945"],
    Fay: [""],
  });
  // Ada is Bram's mother; Bram is Cleo's father.
  const x = ops.addChild(ops.addChild(t, id.Ada!, id.Bram!), id.Bram!, id.Cleo!);

  it("a parent must be born before the child, old enough, and alive at the birth", () => {
    expect(relationIssue(x, id.Bram!, id.Cleo!, "parent")).toMatch(/descendant .* loop/);
    const later = tree({ Kid: ["1950"], Young: ["1945"], Gone: ["1900", "1940"], Same: ["1950"] });
    const k = later.id;
    expect(relationIssue(later.t, k.Kid!, k.Young!, "parent")).toBe(
      "would have been 5 when Kid Example was born",
    );
    expect(relationIssue(later.t, k.Kid!, k.Gone!, "parent")).toBe(
      "died before Kid Example was born",
    );
    expect(relationIssue(later.t, k.Kid!, k.Same!, "parent")).toBe(
      "was born the same year as Kid Example",
    );
    // An adoptive parent only has to be older; dying before the birth still blocks a birth parent only.
    expect(relationIssue(later.t, k.Kid!, k.Young!, "parent", { pedigree: "adopted" })).toBeNull();
    expect(relationIssue(later.t, k.Kid!, k.Gone!, "parent", { pedigree: "adopted" })).toBeNull();
  });

  it("the same rules read the other way for a child", () => {
    expect(relationIssue(x, id.Cleo!, id.Bram!, "child")).toMatch(/ancestor .* loop/);
    expect(relationIssue(x, id.Bram!, id.Eli!, "child")).toBe("was born before Bram Example");
    const late = tree({ P: ["1900", "1950"], C: ["1960"] });
    expect(relationIssue(late.t, late.id.P!, late.id.C!, "child")).toBe(
      "was born after P Example died",
    );
  });

  it("an approximate date gives ten years of slack, so it never locks someone out", () => {
    // Dov is "about 1945": possibly born before 1950, so he can still be Bram's parent... not by age.
    expect(relationIssue(x, id.Bram!, id.Dov!, "parent", { pedigree: "adopted" })).toBeNull();
    expect(datesIssue(x.people[id.Bram!]!, x.people[id.Dov!]!, "parent", "adopted")).toBeNull();
    // Without dates there is nothing to check.
    expect(relationIssue(x, id.Bram!, id.Fay!, "partner")).toBeNull();
  });

  it("existing links and loops are refused for every kind", () => {
    expect(relationIssue(x, id.Bram!, id.Ada!, "parent")).toBe(
      "is already a parent of Bram Example",
    );
    expect(relationIssue(x, id.Ada!, id.Bram!, "child")).toBe("is already a child of Ada Example");
    expect(relationIssue(x, id.Cleo!, id.Ada!, "partner")).toBe("is an ancestor of Cleo Example");
    expect(relationIssue(x, id.Ada!, id.Cleo!, "sibling")).toBe("is a descendant of Ada Example");
    expect(relationIssue(x, id.Ada!, id.Ada!, "partner")).toBe("is the same person");
  });

  it("partners must have been alive at the same time", () => {
    const p = tree({ Old: ["1800", "1850"], New: ["1900"] });
    expect(relationIssue(p.t, p.id.New!, p.id.Old!, "partner")).toBe(
      "died before New Example was born",
    );
    expect(relationIssue(p.t, p.id.Old!, p.id.New!, "partner")).toBe(
      "was born after Old Example died",
    );
  });

  it("a third birth parent is refused, for the form as a whole and per person", () => {
    const two = ops.addParent(x, id.Bram!, id.Eli!);
    expect(formIssue(two, id.Bram!, "parent")).toMatch(/already has two birth parents/);
    expect(formIssue(two, id.Bram!, "parent", "adopted")).toBeNull();
    expect(relationIssue(two, id.Ada!, id.Bram!, "child", { otherParentId: id.Fay! })).toBe(
      "is already a child of Ada Example",
    );
  });

  it("lists suggested people first and keeps the unavailable ones with their reason", () => {
    // Cleo is the child of Bram and Eli; Bram's later partner Fay could adopt Cleo.
    const later = ops.addPartner(ops.addPartner(x, id.Bram!, id.Eli!), id.Bram!, id.Fay!);
    const list = candidatesFor(later, id.Fay!, "child", { pedigree: "adopted" });
    expect(list[0]).toMatchObject({ id: id.Cleo, suggested: true, issue: null });
    expect(list.find((c) => c.id === id.Bram)?.issue).toBe("is the partner of Fay Example");
    expect(list).toHaveLength(5);
  });

  it("the Builder tab uses the same rules", () => {
    const p = previewRelation(x, {
      a: id.Cleo!,
      b: id.Bram!,
      relation: "parent",
      pedigree: "birth",
      partnerKind: "married",
    });
    expect(p.problem).toMatch(/^Not possible: Cleo Example is a descendant of Bram Example/);
  });
});

describe("removing one link leaves the others", () => {
  // Mum and Dad are partners with two children.
  function family() {
    const { t, id } = tree({ Mum: ["1950"], Dad: ["1948"], Kid: ["1980"], Sis: ["1982"] });
    let x = ops.addPartner(t, id.Mum!, id.Dad!);
    x = ops.addChild(x, id.Mum!, id.Kid!, { otherParentId: id.Dad! });
    x = ops.addChild(x, id.Mum!, id.Sis!, { otherParentId: id.Dad!, pedigree: "adopted" });
    const fid = Object.keys(x.families)[0]!;
    return { x, id, fid };
  }

  it("removing a parent keeps the other parent, the partnership and the siblings", () => {
    const { x, id, fid } = family();
    const y = ops.removeParentLink(x, fid, id.Kid!, id.Dad!);
    expect(parentsOf(y, id.Kid!)).toEqual([id.Mum]);
    expect(parentsOf(y, id.Sis!)).toEqual([id.Dad, id.Mum].sort());
    expect(partnersOf(y, id.Mum!)).toEqual([id.Dad]);
    expect(treeSchema.safeParse(y).success).toBe(true);
    // Kid and Sis still share Mum, so they are now half siblings, and not separable on their own.
    expect(ops.siblingsOf(y, id.Kid!)).toEqual([{ id: id.Sis, half: true }]);
    expect(ops.siblingsOf(x, id.Kid!)).toEqual([{ id: id.Sis, half: false }]);
    expect(ops.siblingRemovable(y, id.Kid!, id.Sis!)).toBe(false);
    // Removing the last parent leaves no empty family of one behind.
    const z = ops.removeParentLink(y, Object.keys(y.families).at(-1)!, id.Kid!, id.Mum!);
    expect(parentsOf(z, id.Kid!)).toEqual([]);
    expect(Object.keys(z.families)).toEqual([fid]);
  });

  it("removing a child from one parent keeps them a child of the other, with the same pedigree", () => {
    const { x, id, fid } = family();
    const y = ops.removeParentLink(x, fid, id.Sis!, id.Mum!);
    expect(parentsOf(y, id.Sis!)).toEqual([id.Dad]);
    const link = buildGraph(y).parents.get(id.Sis!)![0]!;
    expect(link.pedigree).toBe("adopted");
  });

  it("ending a partnership keeps both as parents of their children", () => {
    const { x, id, fid } = family();
    const y = ops.removePartnership(x, fid, id.Dad!);
    expect(partnersOf(y, id.Mum!)).toEqual([]);
    expect(parentsOf(y, id.Kid!)).toEqual([id.Dad, id.Mum].sort());
    expect(parentsOf(y, id.Sis!)).toEqual([id.Dad, id.Mum].sort());
    expect(treeSchema.safeParse(y).success).toBe(true);
  });

  it("a sibling recorded without parents can be removed; one sharing a parent cannot", () => {
    const { t, id } = tree({ A: ["1990"], B: ["1992"], C: ["1994"] });
    const x = ops.addSibling(ops.addSibling(t, id.A!, id.B!), id.A!, id.C!);
    expect(ops.siblingRemovable(x, id.A!, id.B!)).toBe(true);
    const y = ops.removeSibling(x, id.A!, id.B!);
    const sibs = (who: string) => buildGraph(y).childOf.get(who) ?? [];
    expect(sibs(id.B!)).toEqual([]);
    expect(sibs(id.A!)).toEqual(sibs(id.C!));
    // Down to one child, the group disappears.
    const z = ops.removeSibling(y, id.A!, id.C!);
    expect(Object.keys(z.families)).toEqual([]);

    const f = family();
    expect(ops.siblingRemovable(f.x, f.id.Kid!, f.id.Sis!)).toBe(false);
    expect(() => ops.removeSibling(f.x, f.id.Kid!, f.id.Sis!)).toThrow(/share a recorded parent/);
  });
});

describe("undo and redo", () => {
  it("each change has a label; undo and redo move between them and a new change clears redo", async () => {
    const { useFamily } = await import("@/lib/family/store");
    const s = () => useFamily.getState();
    s().startEmpty();
    let id = "";
    s().apply(
      (t) => {
        const r = ops.addPerson(t, { given: "Ann" });
        id = r.id;
        return r.tree;
      },
      { label: "Added Ann" },
    );
    s().apply((t) => ops.updatePerson(t, id, { surname: "Example" }), { label: "Updated Ann" });
    expect(s().lastChange).toMatchObject({ label: "Updated Ann", state: "done" });
    expect(
      s()
        .history.map((h) => h.label)
        .slice(-2),
    ).toEqual(["Added Ann", "Updated Ann"]);

    s().undo();
    expect(s().tree.people[id]?.surname).toBe("");
    expect(s().lastChange).toMatchObject({ label: "Updated Ann", state: "undone" });
    expect(s().future.map((f) => f.label)).toEqual(["Updated Ann"]);

    s().redo();
    expect(s().tree.people[id]?.surname).toBe("Example");
    expect(s().lastChange).toMatchObject({ label: "Updated Ann", state: "redone" });

    s().undo();
    s().apply((t) => ops.updatePerson(t, id, { given: "Anna" }), { label: "Renamed" });
    expect(s().future).toEqual([]);
  });

  it("a refused change records nothing", async () => {
    const { useFamily } = await import("@/lib/family/store");
    const s = () => useFamily.getState();
    const before = s().history.length;
    expect(
      s().apply(
        () => {
          throw new ops.OpError("No.");
        },
        { label: "Bad" },
      ),
    ).toBe(false);
    expect(s().history.length).toBe(before);
    expect(s().notice).toEqual({ kind: "error", text: "No." });
  });
});
