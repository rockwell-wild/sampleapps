import { describe, expect, it } from "vitest";
import { parseGedcom, serializeGedcom } from "@/lib/family/gedcom";
import { emptyTree, newPerson, type TreeData } from "@/lib/family/types";

const SAMPLE = `﻿0 HEAD
1 GEDC
2 VERS 5.5.1
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Ada /Quill/
2 GIVN Ada
1 SEX F
1 BIRT
2 DATE ABT 1950
2 PLAC Fictionville
2 SOUR @S1@
1 OCCU Cartographer
1 FAMS @F1@
0 @I2@ INDI
1 NAME Bo /Quill/
1 SEX M
1 FAMS @F1@
0 @I3@ INDI
1 NAME Cy /Quill/
1 NOTE Line one
2 CONT Line two
2 CONC  continues
1 FAMC @F1@
2 PEDI adopted
0 @I4@ INDI
1 NAME Di /Quill/
1 FAMC @F1@
2 PEDI sealing
0 @F1@ FAM
1 HUSB @I2@
1 WIFE @I1@
1 CHIL @I3@
1 CHIL @I4@
1 CHIL @I99@
1 MARR
2 DATE 1975
1 DIV Y
0 @S1@ SOUR
1 TITL A source
0 TRLR
`;

describe("parseGedcom", () => {
  const r = parseGedcom(SAMPLE);
  it("reads people, names, events, notes and sex", () => {
    expect(r.stats).toEqual({ people: 4, families: 1 });
    const ada = r.tree.people.I1!;
    expect(ada).toMatchObject({
      given: "Ada",
      surname: "Quill",
      sex: "F",
      birth: { date: "ABT 1950", place: "Fictionville" },
    });
    expect(r.tree.people.I3!.notes).toBe("Line one\nLine two continues");
  });
  it("reads families, divorce, marriage and pedigree", () => {
    const f = r.tree.families.F1!;
    expect(f.partners).toEqual(["I2", "I1"]);
    expect(f).toMatchObject({
      ended: true,
      kind: "married",
      marriage: { date: "1975", place: "" },
    });
    expect(f.children).toEqual([
      { personId: "I3", pedigree: "adopted" },
      { personId: "I4", pedigree: "birth" },
    ]);
  });
  it("warns about everything it does not import", () => {
    const w = r.warnings.join("\n");
    expect(w).toContain("INDI.OCCU (1)");
    expect(w).toContain("INDI.BIRT.SOUR (1)");
    expect(w).toContain("SOUR (1)");
    expect(w).toContain("sealing");
    expect(w).toMatch(/1 reference to people that are not in the file was dropped/);
  });
  it("rejects non-GEDCOM, oversized and over-limit input", () => {
    expect(() => parseGedcom("hello world")).toThrow(/does not look like/);
    expect(() => parseGedcom("x".repeat(5_000_001))).toThrow(/too large/);
    const many =
      "0 HEAD\n" +
      Array.from({ length: 1001 }, (_, i) => `0 @I${i}@ INDI\n1 NAME A /B/`).join("\n");
    expect(() => parseGedcom(many)).toThrow(/limit/);
  });
  it("tolerates CRLF, odd ids and unreadable lines", () => {
    const g = "0 HEAD\r\n0 @a.b@ INDI\r\n1 NAME Solo //\r\ngarbage line\r\n0 TRLR";
    const res = parseGedcom(g);
    expect(Object.keys(res.tree.people)).toEqual(["a_b"]);
    expect(res.tree.people.a_b!.given).toBe("Solo");
    expect(res.warnings.join()).toMatch(/1 line could not be read/);
  });
  it("shortens over-long values and says so", () => {
    const res = parseGedcom(`0 HEAD\n0 @I1@ INDI\n1 NAME ${"n".repeat(200)} /S/`);
    expect(res.tree.people.I1!.given.length).toBe(80);
    expect(res.warnings.join()).toMatch(/shortened/);
  });
});

describe("serializeGedcom round trip", () => {
  const t: TreeData = emptyTree();
  t.people.a = newPerson("a", {
    given: "Ada",
    surname: "Quill",
    sex: "F",
    birth: { date: "1950", place: "Fictionville" },
    notes: "x".repeat(450) + "\nsecond line",
  });
  t.people.b = newPerson("b", { given: "Bo", sex: "M" });
  t.people.c = newPerson("c", {
    given: "Cy",
    surname: "Quill",
    sex: "U",
    death: { date: "2020", place: "" },
  });
  t.families.f = {
    id: "f",
    partners: ["b", "a"],
    kind: "married",
    ended: true,
    marriage: { date: "1975", place: "Town" },
    children: [{ personId: "c", pedigree: "adopted" }],
  };
  const text = serializeGedcom(t);
  it("keeps lines short and the structure valid", () => {
    expect(Math.max(...text.split("\n").map((l) => l.length))).toBeLessThanOrEqual(255);
    expect(text.startsWith("0 HEAD")).toBe(true);
    expect(text.trimEnd().endsWith("0 TRLR")).toBe(true);
  });
  it("re-imports to the same data without warnings", () => {
    const back = parseGedcom(text);
    expect(back.warnings).toEqual([]);
    expect(back.tree.people.Ia!.notes).toBe(t.people.a!.notes);
    expect(back.tree.people.Ia).toMatchObject({
      given: "Ada",
      surname: "Quill",
      sex: "F",
      birth: { date: "1950", place: "Fictionville" },
    });
    expect(back.tree.people.Ib!.surname).toBe("");
    expect(back.tree.people.Ic!.death.date).toBe("2020");
    expect(back.tree.families.Ff).toMatchObject({
      ended: true,
      kind: "married",
      marriage: { date: "1975", place: "Town" },
      children: [{ personId: "Ic", pedigree: "adopted" }],
    });
    expect(new Set(back.tree.families.Ff!.partners)).toEqual(new Set(["Ia", "Ib"]));
  });
});
