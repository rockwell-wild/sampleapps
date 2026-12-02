import { describe, expect, it } from "vitest";
import { searchPeople } from "@/lib/family/search";
import { sampleTree } from "@/lib/family/sample";

const people = sampleTree().people;
describe("searchPeople", () => {
  it("finds by name regardless of case and accents", () => {
    expect(searchPeople(people, "PELL")[0]!.id).toBe("pell");
    expect(searchPeople(people, "quillfeather").length).toBeGreaterThan(5);
    const accent = {
      ...people,
      x: { ...people.pell!, id: "x", given: "Zoë", surname: "Ångström" },
    };
    expect(searchPeople(accent, "zoe angstrom")[0]!.id).toBe("x");
  });
  it("matches places and notes, ranks names first, and returns all for an empty query", () => {
    expect(searchPeople(people, "gooseberries").map((p) => p.id)).toEqual(["marna"]);
    expect(searchPeople(people, "greywick").length).toBeGreaterThan(2);
    expect(searchPeople(people, "").length).toBe(Object.keys(people).length);
    expect(searchPeople(people, "zzzz")).toEqual([]);
    expect(searchPeople(people, "a", 3).length).toBe(3);
  });
  it("requires every term to match", () => {
    expect(searchPeople(people, "pell nonexistent")).toEqual([]);
    expect(searchPeople(people, "pell quillfeather").map((p) => p.id)).toContain("pell");
  });
});
