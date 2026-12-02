import { describe, expect, it } from "vitest";
import { layoutTree } from "@/lib/family/layout";
import { sampleTree } from "@/lib/family/sample";
import { emptyTree, newPerson } from "@/lib/family/types";

const sample = sampleTree();

function overlaps(nodes: Array<{ left: number; top: number }>) {
  const cells = new Set<string>();
  for (const n of nodes) {
    for (let x = 0; x < 2; x++)
      for (let y = 0; y < 2; y++) {
        const k = `${n.left + x},${n.top + y}`;
        if (cells.has(k)) return true;
        cells.add(k);
      }
  }
  return false;
}

describe("layoutTree", () => {
  it("lays out the sample from every person without overlap, duplicates or hanging", () => {
    for (const id of Object.keys(sample.people)) {
      let l;
      try {
        l = layoutTree(sample, { rootId: id, mode: "family" });
      } catch (e) {
        throw new Error("root " + id + ": " + e);
      }
      const ids = l.nodes.map((n) => n.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids).toContain(id);
      expect(overlaps(l.nodes)).toBe(false);
    }
  });
  it("uses the library for clean data and the simple grid for loops", () => {
    expect(layoutTree(sample, { rootId: "pell", mode: "family" }).engine).toBe("engine");
    const t = emptyTree();
    for (const id of ["a", "b"]) t.people[id] = newPerson(id);
    const fam = (id: string, p: string, c: string) =>
      (t.families[id] = {
        id,
        partners: [p],
        kind: "unknown",
        ended: false,
        marriage: { date: "", place: "" },
        children: [{ personId: c, pedigree: "birth" }],
      });
    fam("f1", "a", "b");
    fam("f2", "b", "a");
    expect(layoutTree(t, { rootId: "a", mode: "family" }).engine).toBe("fallback");
  });
  it("family view of a mid-tree person includes ancestors, partners, siblings and descendants", () => {
    const ids = layoutTree(sample, { rootId: "pell", mode: "family" }).nodes.map((n) => n.id);
    for (const id of [
      "hollis",
      "marna",
      "edric",
      "sabine",
      "tove",
      "wren",
      "juniper",
      "ivo",
      "nell",
      "kit",
      "bea",
    ])
      expect(ids).toContain(id);
    expect(ids).not.toContain("teo-unrelated");
  });
  it("ancestor view shows only the line upwards (plus partners)", () => {
    const ids = layoutTree(sample, { rootId: "nell", mode: "ancestors" }).nodes.map((n) => n.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        "nell",
        "pell",
        "ivo",
        "edric",
        "sabine",
        "hollis",
        "marna",
        "marlo",
      ]),
    );
    expect(ids).not.toContain("bea");
    expect(ids).not.toContain("wren");
  });
  it("descendant view shows only the line downwards", () => {
    const ids = layoutTree(sample, { rootId: "edric", mode: "descendants" }).nodes.map((n) => n.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        "edric",
        "sabine",
        "tove",
        "pell",
        "wren",
        "juniper",
        "nell",
        "kit",
        "sol",
        "bea",
      ]),
    );
    expect(ids).not.toContain("hollis");
    expect(ids).not.toContain("linnea");
  });
  it("collapse hides descendants and reports how many", () => {
    const full = layoutTree(sample, { rootId: "hollis", mode: "descendants" });
    const col = layoutTree(sample, {
      rootId: "hollis",
      mode: "descendants",
      collapsed: new Set(["edric"]),
    });
    expect(col.nodes.length).toBeLessThan(full.nodes.length);
    expect(col.nodes.find((n) => n.id === "edric")!.hiddenChildren).toBeGreaterThan(0);
    expect(col.nodes.map((n) => n.id)).not.toContain("pell");
    expect(col.nodes.map((n) => n.id)).toContain("linnea");
  });
  it("terminates on cyclic data, reports the ignored links", () => {
    const t = emptyTree();
    for (const id of ["x", "y", "z"]) t.people[id] = newPerson(id, { given: id });
    const fam = (id: string, p: string, c: string) =>
      (t.families[id] = {
        id,
        partners: [p],
        kind: "unknown",
        ended: false,
        marriage: { date: "", place: "" },
        children: [{ personId: c, pedigree: "birth" }],
      });
    fam("f1", "x", "y");
    fam("f2", "y", "z");
    fam("f3", "z", "x");
    const l = layoutTree(t, { rootId: "x", mode: "family" });
    expect(l.ignoredLinks.length).toBe(1);
    expect(l.nodes.length).toBe(3);
  });
  it("handles a person alone, same-sex couples, unknown sex and a missing root", () => {
    const t = emptyTree();
    t.people.a = newPerson("a");
    expect(layoutTree(t, { rootId: "a", mode: "family" }).nodes.length).toBe(1);
    expect(layoutTree(t, { rootId: "nope", mode: "family" }).nodes).toEqual([]);
    const l = layoutTree(sample, { rootId: "teo", mode: "family" });
    const teo = l.nodes.find((n) => n.id === "teo")!;
    const jory = l.nodes.find((n) => n.id === "jory")!;
    expect(Math.abs(teo.left - jory.left)).toBeLessThanOrEqual(2);
    expect(teo.top).toBe(jory.top);
  });
});

describe("layoutTree robustness", () => {
  // Deterministic pseudo-random trees: the layout must never throw or hang, and must place the focus.
  function rng(seed: number) {
    return () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  }
  it("survives 300 random trees including remarriage, half siblings, adoption and cycles", () => {
    for (let seed = 1; seed <= 300; seed++) {
      const r = rng(seed);
      const n = 3 + Math.floor(r() * 12);
      const t = emptyTree();
      for (let i = 0; i < n; i++)
        t.people[`p${i}`] = newPerson(`p${i}`, {
          sex: (["M", "F", "U"] as const)[Math.floor(r() * 3)]!,
        });
      const nf = 1 + Math.floor(r() * 6);
      for (let f = 0; f < nf; f++) {
        const partners = [
          ...new Set([
            `p${Math.floor(r() * n)}`,
            ...(r() < 0.7 ? [`p${Math.floor(r() * n)}`] : []),
          ]),
        ];
        const kids = [
          ...new Set(Array.from({ length: Math.floor(r() * 4) }, () => `p${Math.floor(r() * n)}`)),
        ];
        t.families[`f${f}`] = {
          id: `f${f}`,
          partners,
          kind: "married",
          ended: r() < 0.3,
          marriage: { date: "", place: "" },
          children: kids.map((personId) => ({
            personId,
            pedigree: (["birth", "adopted", "foster", "step"] as const)[Math.floor(r() * 4)]!,
          })),
        };
      }
      for (const id of Object.keys(t.people)) {
        for (const mode of ["family", "ancestors", "descendants"] as const) {
          const l = layoutTree(t, { rootId: id, mode });
          expect(l.nodes.map((x) => x.id)).toContain(id);
          expect(new Set(l.nodes.map((x) => x.id)).size).toBe(l.nodes.length);
        }
      }
    }
  });
});
