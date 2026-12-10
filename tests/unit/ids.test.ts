import { describe, expect, it } from "vitest";
import { idPattern, isId } from "@/lib/ids";
import { newId } from "@/lib/data/records";

describe("record id patterns", () => {
  it("match what newId makes, for that prefix only", () => {
    for (let i = 0; i < 50; i++) {
      const id = newId("ord");
      expect(id).toMatch(idPattern("ord"));
      expect(isId("ord", id)).toBe(true);
      expect(isId("acc", id)).toBe(false);
    }
  });

  it("refuse other lengths, letter case, padding and non-strings", () => {
    for (const bad of [
      "ord_abc",
      "ord_abcdefghi",
      "ORD_abcdefgh",
      " ord_abcdefgh",
      "ord_abcdefg!",
      "ord-abcdefgh",
    ])
      expect(isId("ord", bad)).toBe(false);
    expect(isId("ord", undefined)).toBe(false);
    expect(isId("ord", ["ord_abcdefgh"])).toBe(false);
  });
});
