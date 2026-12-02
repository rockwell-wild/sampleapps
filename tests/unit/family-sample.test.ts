import { describe, expect, it } from "vitest";
import { parseGedcom, serializeGedcom } from "@/lib/family/gedcom";
import { buildGraph } from "@/lib/family/graph";
import { findRelationship } from "@/lib/family/relationship";
import { SAMPLE_FOCUS_ID, sampleTree } from "@/lib/family/sample";
import { validateTree } from "@/lib/family/validate";

describe("sample family", () => {
  const t = sampleTree();
  it("is flagged as sample data, big enough, and free of warnings", () => {
    expect(t.sample).toBe(true);
    expect(Object.keys(t.people).length).toBeGreaterThanOrEqual(25);
    expect(validateTree(t)).toEqual([]);
    expect(t.people[SAMPLE_FOCUS_ID]).toBeDefined();
  });
  it("covers the required structures", () => {
    const g = buildGraph(t);
    expect(g.partners.get("edric")!.length).toBe(2); // remarriage
    expect(findRelationship(t, "pell", "juniper")!.label).toBe("half-sibling");
    expect(
      Object.values(t.families).some((f) => f.children.some((c) => c.pedigree === "adopted")),
    ).toBe(true);
    expect(g.children.get("orrin")).toBeUndefined(); // childless couple
    expect(g.partners.get("orrin")!.length).toBe(1);
    expect(findRelationship(t, "nell", "maris")!.label).toBe(
      "first cousin once removed".replace("first cousin once removed", "first cousin once removed"),
    );
  });
  it("round-trips through GEDCOM", () => {
    const back = parseGedcom(serializeGedcom(t));
    expect(back.warnings).toEqual([]);
    expect(Object.keys(back.tree.people).length).toBe(Object.keys(t.people).length);
  });
});
