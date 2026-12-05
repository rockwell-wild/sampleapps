import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { marginBps, orderNet, totalsOf } from "@/lib/orders/totals";
import { APPROVAL_DISCOUNT_BPS, APPROVAL_LIMIT_TEXT, type PricedLine } from "@/lib/pricing/types";

/** Review finding P2-19: one place sums an order, and one constant is the approval limit. */

const line = (p: Partial<PricedLine>) => ({
  pricing: {
    grossListMinor: 0,
    netTotalMinor: 0,
    costTotalMinor: 0,
    rebateMinor: 0,
    ...p,
  } as PricedLine,
});

describe("order totals", () => {
  it("sums list, net, cost and rebate in one pass, with margin over net", () => {
    const t = totalsOf([
      line({
        grossListMinor: 10_000,
        scheduledListMinor: 12_000,
        netTotalMinor: 9_000,
        costTotalMinor: 3_000,
        rebateMinor: 100,
      }),
      line({ grossListMinor: 5_000, netTotalMinor: 5_000, costTotalMinor: 4_000 }),
    ]);
    // the scheduled list when a line has one, the gross list for lines stored before it existed
    expect(t).toEqual({
      list: 17_000,
      net: 14_000,
      cost: 7_000,
      rebate: 100,
      marginBps: 5_000,
    });
    expect(orderNet({ lines: [line({ netTotalMinor: 9_000 }), line({ netTotalMinor: 1 })] })).toBe(
      9_001,
    );
  });

  it("an empty order is all zeros with no margin", () => {
    expect(totalsOf([])).toEqual({ list: 0, net: 0, cost: 0, rebate: 0, marginBps: null });
    expect(marginBps(0, 500)).toBeNull();
    expect(marginBps(1_000, 1_500)).toBe(-5_000);
  });
});

describe("the approval limit", () => {
  it("copy reads it from APPROVAL_DISCOUNT_BPS", () => {
    expect(APPROVAL_LIMIT_TEXT).toBe(`${APPROVAL_DISCOUNT_BPS / 100}%`);
  });

  it("is not written out as a number anywhere else", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = path.join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(name)) files.push(p);
      }
    };
    for (const d of ["lib", "components", "app"]) walk(path.join(process.cwd(), d));
    const hits = files
      .filter((f) => !f.endsWith(path.join("lib", "pricing", "types.ts")))
      .flatMap((f) =>
        readFileSync(f, "utf8")
          .split("\n")
          .map((text, i) => ({ f: path.relative(process.cwd(), f), i: i + 1, text }))
          .filter(({ text }) => /\b20%|bps\s*>=?\s*2000\b/.test(text)),
      )
      .map(({ f, i }) => `${f}:${i}`);
    expect(hits).toEqual([]);
  });
});
