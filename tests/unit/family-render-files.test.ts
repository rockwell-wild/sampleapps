import { describe, expect, it } from "vitest";
import { exportJson, parseImport } from "@/lib/family/files";
import { serializeGedcom } from "@/lib/family/gedcom";
import { layoutTree } from "@/lib/family/layout";
import { renderStaticSvg, truncate } from "@/lib/family/render";
import { sampleTree } from "@/lib/family/sample";
import { newPerson } from "@/lib/family/types";

describe("static SVG", () => {
  const t = sampleTree();
  it("contains every placed person, literal colors only, and is well formed", () => {
    const l = layoutTree(t, { rootId: "pell", mode: "family" });
    const svg = renderStaticSvg(t, l, { title: "Sample", focusId: "pell" });
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).not.toContain("var(--");
    expect(svg).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
    for (const n of l.nodes) expect(svg).toContain(t.people[n.id]!.given);
    expect((svg.match(/<svg/g) ?? []).length).toBe(1);
  });
  it("escapes hostile text", () => {
    const t2 = sampleTree();
    t2.people.pell = newPerson("pell", { given: `<script>alert(1)</script>"&`, surname: "x" });
    const svg = renderStaticSvg(t2, layoutTree(t2, { rootId: "pell", mode: "family" }));
    expect(svg).not.toContain("<script>");
    expect(svg).toContain("&lt;script&gt;");
  });
  it("truncates with an ellipsis", () => {
    expect(truncate("abcdefghij", 5)).toBe("abcd…");
    expect(truncate("abc", 5)).toBe("abc");
  });
});

describe("parseImport", () => {
  const t = sampleTree();
  it("round-trips JSON and clears the sample flag", () => {
    const r = parseImport(exportJson(t));
    expect(r.format).toBe("json");
    expect(r.tree.sample).toBe(false);
    expect(Object.keys(r.tree.people).length).toBe(Object.keys(t.people).length);
    expect(r.warnings).toEqual([]);
  });
  it("detects GEDCOM and reports warnings", () => {
    const r = parseImport(serializeGedcom(t).replace("0 TRLR", "0 _CUSTOM x\n0 TRLR"));
    expect(r.format).toBe("gedcom");
    expect(r.warnings.join()).toContain("_CUSTOM");
  });
  it("rejects bad JSON, wrong shape and drops dangling links with a warning", () => {
    expect(() => parseImport("{ nope")).toThrow(/not valid JSON/);
    expect(() => parseImport('{"a":1}')).toThrow(/not a tree/);
    const bad = JSON.parse(exportJson(t));
    bad.families.f1.children.push({ personId: "ghost", pedigree: "birth" });
    const r = parseImport(JSON.stringify(bad));
    expect(r.warnings.join()).toMatch(/1 link/);
    expect(r.tree.families.f1!.children.some((c) => c.personId === "ghost")).toBe(false);
  });
});
