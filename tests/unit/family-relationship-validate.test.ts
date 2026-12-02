import { describe, expect, it } from "vitest";
import { bloodLabel, findRelationship } from "@/lib/family/relationship";
import { validateTree } from "@/lib/family/validate";
import { emptyTree, newPerson, type Pedigree, type Sex, type TreeData } from "@/lib/family/types";

interface P {
  id: string;
  sex?: Sex;
  b?: string;
  d?: string;
}
interface F {
  id: string;
  partners: string[];
  kids: Array<string | [string, Pedigree]>;
  ended?: boolean;
}
function make(people: P[], families: F[]): TreeData {
  const t = emptyTree();
  for (const p of people)
    t.people[p.id] = newPerson(p.id, {
      given: p.id,
      sex: p.sex ?? "U",
      birth: { date: p.b ?? "", place: "" },
      death: { date: p.d ?? "", place: "" },
    });
  for (const f of families)
    t.families[f.id] = {
      id: f.id,
      partners: f.partners,
      kind: "married",
      ended: f.ended ?? false,
      marriage: { date: "", place: "" },
      children: f.kids.map((k) =>
        typeof k === "string"
          ? { personId: k, pedigree: "birth" as const }
          : { personId: k[0], pedigree: k[1] },
      ),
    };
  return t;
}

describe("bloodLabel", () => {
  it.each([
    [1, 0, "F", false, "mother"],
    [2, 0, "M", false, "grandfather"],
    [3, 0, "U", false, "great-grandparent"],
    [4, 0, "F", false, "great-great-grandmother"],
    [0, 1, "M", false, "son"],
    [0, 3, "F", false, "great-granddaughter"],
    [1, 1, "F", false, "sister"],
    [1, 1, "M", true, "half-brother"],
    [1, 2, "F", false, "niece"],
    [1, 3, "M", false, "great-nephew"],
    [2, 1, "F", false, "aunt"],
    [2, 1, "U", false, "sibling of a parent"],
    [2, 1, "U", true, "half-sibling of a parent"],
    [3, 1, "U", false, "sibling of a grandparent"],
    [4, 1, "U", false, "sibling of a great-grandparent"],
    [2, 1, "M", true, "half-uncle"],
    [3, 1, "M", false, "great-uncle"],
    [2, 2, "U", false, "first cousin"],
    [3, 3, "U", false, "second cousin"],
    [3, 2, "U", false, "first cousin once removed"],
    [4, 2, "U", false, "first cousin twice removed"],
    [4, 3, "U", false, "second cousin once removed"],
    [2, 2, "U", true, "half-first cousin"],
  ] as const)("a=%i b=%i -> %s", (a, b, sex, half, label) => {
    expect(bloodLabel(a, b, sex, half)).toBe(label);
  });
});

describe("findRelationship", () => {
  // gp+gm -> p1, p2 ; p1 -> c1 ; p2 -> c2 ; c1 -> d1 ; c2 -> d2
  const t = make(
    [
      { id: "gp", sex: "M" },
      { id: "gm", sex: "F" },
      { id: "p1", sex: "M" },
      { id: "p2", sex: "F" },
      { id: "c1", sex: "F" },
      { id: "c2", sex: "M" },
      { id: "d1", sex: "F" },
      { id: "d2", sex: "M" },
      { id: "sp", sex: "F" },
      { id: "x", sex: "M" },
    ],
    [
      { id: "f0", partners: ["gp", "gm"], kids: ["p1", "p2"] },
      { id: "f1", partners: ["p1"], kids: ["c1"] },
      { id: "f2", partners: ["p2"], kids: ["c2"] },
      { id: "f3", partners: ["c1"], kids: ["d1"] },
      { id: "f4", partners: ["c2"], kids: ["d2"] },
      { id: "f5", partners: ["c1", "sp"], kids: [] },
    ],
  );
  it("finds cousins and removals", () => {
    expect(findRelationship(t, "c1", "c2")!.label).toBe("first cousin");
    expect(findRelationship(t, "d1", "d2")!.label).toBe("second cousin");
    expect(findRelationship(t, "d1", "c2")!.label).toBe("first cousin once removed");
    expect(findRelationship(t, "d1", "c2")!.sentence).toBe("c2 is d1's first cousin once removed.");
  });
  it("finds direct lines, siblings and aunts", () => {
    expect(findRelationship(t, "d1", "gp")!.label).toBe("great-grandfather");
    expect(findRelationship(t, "gp", "d1")!.label).toBe("great-granddaughter");
    expect(findRelationship(t, "p1", "p2")!.label).toBe("sister");
    expect(findRelationship(t, "c1", "p2")!.label).toBe("aunt");
    expect(findRelationship(t, "p2", "c1")!.label).toBe("niece");
    expect(findRelationship(t, "p1", "p2")!.commonAncestors.sort()).toEqual(["gm", "gp"]);
  });
  it("handles partners, in-laws, none and self", () => {
    expect(findRelationship(t, "c1", "sp")!.label).toBe("wife");
    expect(findRelationship(t, "sp", "d1")!.kind).toBe("step");
    expect(findRelationship(t, "sp", "p1")!.kind).toBe("in-law");
    expect(findRelationship(t, "c1", "x")!.kind).toBe("none");
    expect(findRelationship(t, "c1", "x")!.sentence).toMatch(/No family connection/);
    expect(findRelationship(t, "c1", "c1")!.kind).toBe("self");
    expect(findRelationship(t, "c1", "nobody")).toBeNull();
  });
  it("detects half siblings and ended partnerships", () => {
    const h = make(
      [
        { id: "a", sex: "M" },
        { id: "b", sex: "F" },
        { id: "c", sex: "F" },
        { id: "k1", sex: "M" },
        { id: "k2", sex: "F" },
      ],
      [
        { id: "f1", partners: ["a", "b"], kids: ["k1"], ended: true },
        { id: "f2", partners: ["a", "c"], kids: ["k2"] },
      ],
    );
    expect(findRelationship(h, "k1", "k2")!.label).toBe("half-sister");
    expect(findRelationship(h, "a", "b")!.label).toBe("ex-wife");
  });
  it("finds step relations and terminates on cyclic data", () => {
    const s = make(
      [
        { id: "p", sex: "F" },
        { id: "k", sex: "M" },
      ],
      [{ id: "f", partners: ["p"], kids: [["k", "step"]] }],
    );
    expect(findRelationship(s, "k", "p")!.label).toBe("stepmother");
    expect(findRelationship(s, "p", "k")!.label).toBe("stepson");
    const c = make(
      [{ id: "x" }, { id: "y" }],
      [
        { id: "f1", partners: ["x"], kids: ["y"] },
        { id: "f2", partners: ["y"], kids: ["x"] },
      ],
    );
    expect(() => findRelationship(c, "x", "y")).not.toThrow();
  });
});

describe("validateTree", () => {
  const codes = (t: TreeData) => validateTree(t).map((w) => w.code);
  it("returns nothing for a sane tree", () => {
    expect(
      codes(
        make(
          [
            { id: "p", b: "1950" },
            { id: "k", b: "1980" },
          ],
          [{ id: "f", partners: ["p"], kids: ["k"] }],
        ),
      ),
    ).toEqual([]);
  });
  it("warns, never throws, on impossible data", () => {
    expect(
      codes(
        make(
          [
            { id: "p", b: "1990" },
            { id: "k", b: "1980" },
          ],
          [{ id: "f", partners: ["p"], kids: ["k"] }],
        ),
      ),
    ).toContain("child_before_parent");
    expect(
      codes(
        make(
          [
            { id: "p", b: "1980" },
            { id: "k", b: "1985" },
          ],
          [{ id: "f", partners: ["p"], kids: ["k"] }],
        ),
      ),
    ).toContain("parent_too_young");
    expect(
      codes(
        make(
          [
            { id: "p", b: "1950", d: "1960" },
            { id: "k", b: "1970" },
          ],
          [{ id: "f", partners: ["p"], kids: ["k"] }],
        ),
      ),
    ).toContain("born_after_parent_death");
    expect(codes(make([{ id: "p", b: "1950", d: "1949" }], []))).toContain("death_before_birth");
    expect(
      codes(
        make(
          [{ id: "x" }, { id: "y" }],
          [
            { id: "f1", partners: ["x"], kids: ["y"] },
            { id: "f2", partners: ["y"], kids: ["x"] },
          ],
        ),
      ),
    ).toContain("cycle");
    expect(codes(make([{ id: "p" }], [{ id: "f", partners: ["p"], kids: ["p"] }]))).toContain(
      "partner_is_child",
    );
  });
  it("allows a father to die up to a year before the birth, ignores step parents, flags 3 birth parents", () => {
    expect(
      codes(
        make(
          [
            { id: "p", b: "1950", d: "1979" },
            { id: "k", b: "1980" },
          ],
          [{ id: "f", partners: ["p"], kids: ["k"] }],
        ),
      ),
    ).toEqual([]);
    expect(
      codes(
        make(
          [
            { id: "p", b: "1990" },
            { id: "k", b: "1980" },
          ],
          [{ id: "f", partners: ["p"], kids: [["k", "step"]] }],
        ),
      ),
    ).toEqual([]);
    const t = make(
      [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "k" }],
      [
        { id: "f1", partners: ["a"], kids: ["k"] },
        { id: "f2", partners: ["b"], kids: ["k"] },
        { id: "f3", partners: ["c"], kids: ["k"] },
      ],
    );
    expect(codes(t)).toContain("extra_birth_parents");
  });
  it("uses approximate years and ignores unknown ones", () => {
    expect(
      codes(
        make(
          [
            { id: "p", b: "about 1990" },
            { id: "k", b: "" },
          ],
          [{ id: "f", partners: ["p"], kids: ["k"] }],
        ),
      ),
    ).toEqual([]);
  });
});

describe("derived step relations", () => {
  const t = make(
    [
      { id: "tove", sex: "F" },
      { id: "wick", sex: "M" },
      { id: "edric", sex: "M" },
    ],
    [
      { id: "f1", partners: ["tove"], kids: ["wick"] },
      { id: "f2", partners: ["edric", "tove"], kids: [] },
    ],
  );
  it("derives stepparent and stepchild from partnerships", () => {
    expect(findRelationship(t, "edric", "wick")!.label).toBe("stepson");
    expect(findRelationship(t, "wick", "edric")!.label).toBe("stepfather");
  });
});
