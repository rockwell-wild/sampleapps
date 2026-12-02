import { describe, expect, it } from "vitest";
import { lifespan, parseDate } from "@/lib/family/dates";
import { ancestorsOf, buildGraph, descendantsOf, peopleInCycles } from "@/lib/family/graph";
import { emptyTree, newPerson, treeSchema, type TreeData } from "@/lib/family/types";

describe("parseDate", () => {
  it.each([
    ["12 Mar 1931", 1931, false],
    ["1931", 1931, false],
    ["about 1950", 1950, true],
    ["abt. 1850", 1850, true],
    ["c. 1920", 1920, true],
    ["~1888", 1888, true],
    ["before 1900", 1900, true],
    ["between 1920 and 1925", 1920, true],
    ["1920-1925", 1920, true],
    ["Spring 876", 876, false],
    ["", null, false],
    ["unknown", null, false],
    ["12/03/31", null, false],
  ])("%s", (text, year, approx) => {
    expect(parseDate(text)).toEqual({ year, approx });
  });
  it("ignores numbers that are not plausible years", () => {
    expect(parseDate("12345").year).toBeNull();
    expect(parseDate("5 Mar").year).toBeNull();
  });
});

describe("lifespan", () => {
  it("formats the combinations", () => {
    expect(lifespan({ date: "1931" }, { date: "2004" })).toBe("1931 to 2004");
    expect(lifespan({ date: "about 1850" }, { date: "1920" })).toBe("c. 1850 to 1920");
    expect(lifespan({ date: "1990" }, { date: "" })).toBe("born 1990");
    expect(lifespan({ date: "1990" }, { date: "unknown" })).toBe("1990 to ?");
    expect(lifespan({ date: "" }, { date: "1920" })).toBe("died 1920");
    expect(lifespan({ date: "" }, { date: "" })).toBe("");
  });
});

function tree(spec: {
  people: string[];
  families: Array<{ id: string; partners: string[]; children: Array<[string, string?]> }>;
}): TreeData {
  const t = emptyTree();
  for (const p of spec.people) t.people[p] = newPerson(p, { given: p });
  for (const f of spec.families)
    t.families[f.id] = {
      id: f.id,
      partners: f.partners,
      kind: "married",
      ended: false,
      marriage: { date: "", place: "" },
      children: f.children.map(([personId, pedigree]) => ({
        personId,
        pedigree: (pedigree ?? "birth") as never,
      })),
    };
  return t;
}

describe("graph", () => {
  const t = tree({
    people: ["gp", "gm", "a", "b", "c"],
    families: [
      { id: "f1", partners: ["gp", "gm"], children: [["a"], ["b"]] },
      { id: "f2", partners: ["a"], children: [["c"]] },
    ],
  });
  const g = buildGraph(t);
  it("indexes parents, children and partners", () => {
    expect(
      g.parents
        .get("a")!
        .map((p) => p.id)
        .sort(),
    ).toEqual(["gm", "gp"]);
    expect(g.children.get("gp")!.map((c) => c.id)).toEqual(["a", "b"]);
    expect(g.partners.get("gp")![0]).toMatchObject({ id: "gm", familyId: "f1" });
    expect(g.parents.get("c")!.map((p) => p.id)).toEqual(["a"]); // single parent
  });
  it("ancestors and descendants with distances", () => {
    expect([...ancestorsOf(g, "c")]).toEqual([
      ["a", 1],
      ["gp", 2],
      ["gm", 2],
    ]);
    expect(Object.fromEntries(descendantsOf(g, "gp"))).toEqual({ a: 1, b: 1, c: 2 });
    expect(ancestorsOf(g, "c", { maxDepth: 1 }).size).toBe(1);
  });
  it("step links are excluded unless asked for", () => {
    const s = tree({
      people: ["p", "k"],
      families: [{ id: "f", partners: ["p"], children: [["k", "step"]] }],
    });
    const gs = buildGraph(s);
    expect(ancestorsOf(gs, "k").size).toBe(0);
    expect(ancestorsOf(gs, "k", { includeStep: true }).size).toBe(1);
  });
  it("detects cycles without hanging, and ignores dangling ids", () => {
    const cyc = tree({
      people: ["x", "y"],
      families: [
        { id: "f1", partners: ["x"], children: [["y"]] },
        { id: "f2", partners: ["y"], children: [["x"]] },
      ],
    });
    expect(peopleInCycles(cyc).sort()).toEqual(["x", "y"]);
    expect(peopleInCycles(t)).toEqual([]);
    const dangling = tree({
      people: ["a"],
      families: [{ id: "f", partners: ["a", "ghost"], children: [["ghost2"]] }],
    });
    expect(() => buildGraph(dangling)).not.toThrow();
    expect(buildGraph(dangling).children.size).toBe(0);
  });
  it("a person listed as their own parent is not their own ancestor via a self-link", () => {
    const self = tree({
      people: ["z"],
      families: [{ id: "f", partners: ["z"], children: [["z"]] }],
    });
    expect(buildGraph(self).parents.get("z")).toBeUndefined();
  });
});

describe("schema", () => {
  it("accepts a valid tree and rejects bad photos and unknown keys", () => {
    const t = tree({ people: ["a"], families: [] });
    expect(treeSchema.safeParse(t).success).toBe(true);
    expect(treeSchema.safeParse({ ...t, extra: 1 }).success).toBe(false);
    t.people.a!.photo = "data:image/png;base64,AAAA";
    expect(treeSchema.safeParse(t).success).toBe(true);
    t.people.a!.photo = "https://example.com/x.png";
    expect(treeSchema.safeParse(t).success).toBe(false);
    t.people.a!.photo = "data:image/svg+xml;base64,AAAA";
    expect(treeSchema.safeParse(t).success).toBe(false);
  });
});
