import { describe, expect, it } from "vitest";
import { auditSources } from "@/lib/family/audit";
import { lifeLabel } from "@/lib/family/dates";
import { exportJson, parseImport } from "@/lib/family/files";
import * as ops from "@/lib/family/ops";
import { livingCount, redactLiving } from "@/lib/family/privacy";
import { sampleTree } from "@/lib/family/sample";
import { sourcedSampleTree } from "@/lib/family/sample-sourced";
import { buildTimeline } from "@/lib/family/timeline";
import { searchPeople } from "@/lib/family/search";
import { emptyTree, newPerson, treeSchema, type TreeData } from "@/lib/family/types";

function base(): TreeData {
  let t = emptyTree();
  t = ops.addSource(t, { title: "Census", kind: "primary" }).tree;
  t = ops.addSource(t, { title: "Family account", kind: "secondary" }).tree;
  return t;
}
const ids = (t: TreeData) => Object.values(t.sources).map((s) => s.id);

describe("source catalog ops", () => {
  it("adds, edits, counts usage and deletes, clearing citations", () => {
    let t = base();
    const [prim, sec] = ids(t) as [string, string];
    const a = ops.addPerson(t, {
      given: "Ann",
      birth: { date: "1900", place: "", conf: "confirmed", src: prim },
    });
    t = a.tree;
    t = ops.updatePerson(t, a.id, { noteConf: "unverified", noteSrc: sec, notes: "x" });
    expect(ops.sourceUsage(t)).toEqual({ [prim]: 1, [sec]: 1 });
    t = ops.updateSource(t, prim, { title: "Census 1930" });
    expect(t.sources[prim]!.title).toBe("Census 1930");
    t = ops.deleteSource(t, prim);
    expect(t.sources[prim]).toBeUndefined();
    expect(t.people[a.id]!.birth.src).toBeUndefined();
    expect(t.people[a.id]!.birth.conf).toBe("confirmed"); // tier stays so the audit flags it
    expect(auditSources(t).map((i) => i.code)).toContain("tier_without_source");
    expect(treeSchema.safeParse(t).success).toBe(true);
  });
  it("refuses unknown sources and enforces the limit", () => {
    expect(() => ops.updateSource(emptyTree(), "nope", { title: "x" })).toThrow(ops.OpError);
    expect(() => ops.deleteSource(emptyTree(), "nope")).toThrow(ops.OpError);
    let t = emptyTree();
    for (let i = 0; i < 100; i++) t = ops.addSource(t).tree;
    expect(() => ops.addSource(t)).toThrow(/up to 100/);
  });
});

describe("audit rules", () => {
  it("flags confirmed-on-secondary, unknown source, tier without source and living with a death date", () => {
    let t = base();
    const [prim, sec] = ids(t) as [string, string];
    t = ops.addPerson(t, {
      given: "A",
      birth: { date: "1900", place: "", conf: "confirmed", src: sec },
      death: { date: "1970", place: "", conf: "probable", src: "ghost" },
      noteConf: "possible",
    }).tree;
    t = ops.addPerson(t, { given: "B", living: true, death: { date: "2000", place: "" } }).tree;
    t = ops.addPerson(t, {
      given: "OK",
      birth: { date: "1900", place: "", conf: "confirmed", src: prim },
    }).tree;
    const codes = auditSources(t)
      .map((i) => i.code)
      .sort();
    expect(codes).toEqual([
      "confirmed_secondary",
      "living_with_death",
      "tier_without_source",
      "unknown_source",
    ]);
  });
  it("checks marriages too and is quiet for facts with no research metadata", () => {
    let t = base();
    const [, sec] = ids(t) as [string, string];
    const a = ops.addPerson(t, { given: "A" });
    const b = ops.addPerson(a.tree, { given: "B" });
    t = ops.addPartner(b.tree, a.id, b.id);
    expect(auditSources(t)).toEqual([]);
    const fid = Object.keys(t.families)[0]!;
    t = ops.updateFamily(t, fid, {
      marriage: { date: "1925", place: "", conf: "confirmed", src: sec },
    });
    expect(auditSources(t).map((i) => i.code)).toEqual(["confirmed_secondary"]);
  });
  it("the sourced sample passes its own audit, the large sample has nothing to audit", () => {
    expect(auditSources(sourcedSampleTree())).toEqual([]);
    expect(auditSources(sampleTree())).toEqual([]);
  });
});

describe("living privacy", () => {
  const withLiving = (): TreeData => {
    let t = emptyTree();
    t = ops.addPerson(t, {
      given: "Liv",
      living: true,
      birth: { date: "1990", place: "Secret Town", conf: "confirmed", src: "s" },
      notes: "private",
      noteConf: "unverified",
      photo: "data:image/png;base64,AAAA",
      log: [{ date: "d", text: "t" }],
    }).tree;
    return ops.addPerson(t, { given: "Dead", birth: { date: "1900", place: "Leeds" } }).tree;
  };
  it("redacts everything but name, sex and the flag, and leaves other people alone", () => {
    const t = withLiving();
    const r = redactLiving(t);
    const liv = Object.values(r.people).find((p) => p.given === "Liv")!;
    expect(liv).toMatchObject({ living: true, notes: "", birth: { date: "", place: "" } });
    expect(liv.photo).toBeUndefined();
    expect(liv.log).toBeUndefined();
    expect(liv.noteConf).toBeUndefined();
    expect(Object.values(r.people).find((p) => p.given === "Dead")!.birth.place).toBe("Leeds");
    expect(livingCount(t)).toBe(1);
    // the original is untouched, so unticking the flag restores everything
    expect(Object.values(t.people).find((p) => p.given === "Liv")!.birth.place).toBe("Secret Town");
    expect(redactLiving(emptyTree())).toBeDefined();
  });
  it("is applied by JSON export, search, timeline and labels", () => {
    const t = withLiving();
    const json = exportJson(t);
    expect(json).not.toContain("Secret Town");
    expect(json).not.toContain("private");
    expect(json).not.toContain("1990");
    expect(parseImport(json).tree.people).toBeDefined();
    expect(searchPeople(redactLiving(t).people, "Secret", 5)).toHaveLength(0);
    expect(buildTimeline(redactLiving(t)).events.map((e) => e.label)).toEqual(["Born: Dead"]);
    expect(lifeLabel(Object.values(t.people).find((p) => p.given === "Liv")!)).toBe("living");
  });
});

describe("sourced sample", () => {
  const t = sourcedSampleTree();
  it("is valid, has 17 people and 5 sources, and marks living people", () => {
    expect(treeSchema.safeParse(t).success).toBe(true);
    expect(Object.keys(t.people)).toHaveLength(17);
    expect(Object.keys(t.sources)).toHaveLength(5);
    expect(t.sample).toBe(true);
    expect(livingCount(t)).toBe(8);
    for (const p of Object.values(t.people))
      if (p.living) expect(p.birth.date + p.death.date).toBe("");
  });
  it("keeps the deliberately unconnected spouse unconnected", () => {
    const marcus = Object.values(t.people).find((p) => p.given === "Marcus")!;
    const fams = Object.values(t.families).filter((f) => f.partners.includes(marcus.id));
    expect(fams).toHaveLength(1);
    expect(fams[0]!.children).toHaveLength(0);
    expect(
      Object.values(t.families).some((f) => f.children.some((c) => c.personId === marcus.id)),
    ).toBe(false);
  });
  it("secondary sources are never confirmed", () => {
    for (const p of Object.values(t.people))
      for (const e of [p.birth, p.death])
        if (e.src && t.sources[e.src]!.kind === "secondary") expect(e.conf).not.toBe("confirmed");
  });
  it("old trees without sources still load", () => {
    const old = { version: 1, sample: false, people: { a: newPerson("a") }, families: {} };
    expect(treeSchema.parse(old).sources).toEqual({});
  });
});
