import { describe, expect, it } from "vitest";
import { createRng, hashSeed } from "@/lib/rng";

describe("seeded rng", () => {
  it("is deterministic for the same seed", () => {
    const a = createRng("acct-1");
    const b = createRng("acct-1");
    expect(Array.from({ length: 20 }, () => a.next())).toEqual(
      Array.from({ length: 20 }, () => b.next()),
    );
  });

  it("differs across seeds", () => {
    expect(createRng("a").next()).not.toBe(createRng("b").next());
  });

  it("int is inclusive and bounded", () => {
    const r = createRng(42);
    const seen = new Set<number>();
    for (let i = 0; i < 500; i++) {
      const n = r.int(3, 6);
      expect(n).toBeGreaterThanOrEqual(3);
      expect(n).toBeLessThanOrEqual(6);
      seen.add(n);
    }
    expect(seen.size).toBe(4);
  });

  it("rejects bad ranges and empty picks", () => {
    expect(() => createRng(1).int(5, 1)).toThrow(RangeError);
    expect(() => createRng(1).pick([])).toThrow(RangeError);
  });

  it("shuffle returns a permutation without mutating input", () => {
    const input = [1, 2, 3, 4, 5, 6];
    const out = createRng("s").shuffle(input);
    expect(input).toEqual([1, 2, 3, 4, 5, 6]);
    expect([...out].sort()).toEqual(input);
  });

  it("hashSeed is stable", () => {
    expect(hashSeed("hello")).toBe(hashSeed("hello"));
    expect(hashSeed("hello")).not.toBe(hashSeed("hellp"));
  });
});
