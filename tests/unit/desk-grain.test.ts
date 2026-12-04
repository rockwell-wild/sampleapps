import { describe, expect, it } from "vitest";
import { grainStreaks, seeded, WOOD_TOPS } from "@/lib/desk/grain";

describe("desk grain", () => {
  it("is deterministic for a seed and differs between seeds", () => {
    expect(grainStreaks(7)).toEqual(grainStreaks(7));
    expect(grainStreaks(7)).not.toEqual(grainStreaks(8));
    expect(seeded(1)()).toBe(seeded(1)());
  });
  it("keeps every streak inside the board", () => {
    for (const s of grainStreaks(3, 500)) {
      expect(s.at).toBeGreaterThanOrEqual(0);
      expect(s.at).toBeLessThan(1);
      expect(s.tone).toBeGreaterThanOrEqual(0);
      expect(s.tone).toBeLessThanOrEqual(1);
      expect(s.width).toBeGreaterThan(0);
    }
  });
  it("only wood tops get grain", () => {
    expect(WOOD_TOPS).toEqual(["oak", "walnut", "birch"]);
  });
});
