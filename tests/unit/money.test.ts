import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  allocate,
  formatBps,
  formatMoney,
  fromUsdMinor,
  marginBps,
  mulDiv,
  parseMajor,
  pct,
  toMajor,
} from "@/lib/money";

describe("mulDiv rounding (half away from zero)", () => {
  it.each([
    [5, 1, 2, 3],
    [-5, 1, 2, -3],
    [4, 1, 2, 2],
    [1, 1, 3, 0],
    [2, 1, 3, 1],
    [-2, 1, 3, -1],
    [7, -1, 2, -4],
    [-7, -1, 2, 4],
    [0, 5, 3, 0],
  ])("mulDiv(%i,%i,%i)=%i", (a, n, d, want) => {
    expect(mulDiv(a, n, d)).toBe(want);
  });
  it("is exact for large values (no float drift)", () => {
    expect(mulDiv(9_000_000_000_000, 9_999, 10_000)).toBe(8_999_100_000_000);
  });
  it("rejects non-integers and zero divisor", () => {
    expect(() => mulDiv(1.5, 1, 1)).toThrow(TypeError);
    expect(() => mulDiv(1, 1, 0)).toThrow(RangeError);
  });
  it("throws on overflow instead of silently losing precision", () => {
    expect(() => mulDiv(Number.MAX_SAFE_INTEGER, 10, 1)).toThrow(RangeError);
  });
});

describe("pct and margin", () => {
  it("pct", () => {
    expect(pct(10_000, 1_250)).toBe(1_250);
    expect(pct(999, 500)).toBe(50); // 49.95 -> 50
    expect(pct(-999, 500)).toBe(-50);
  });
  it("marginBps", () => {
    expect(marginBps(1_000, 400)).toBe(6_000);
    expect(marginBps(1_000, 1_200)).toBe(-2_000);
    expect(marginBps(0, 10)).toBeNull();
  });
});

describe("allocate (largest remainder)", () => {
  it("splits evenly with remainder to earliest", () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
  });
  it("is proportional", () => {
    expect(allocate(1_000, [1, 2, 3, 4])).toEqual([100, 200, 300, 400]);
  });
  it("handles zero weights and empty", () => {
    expect(allocate(10, [0, 0])).toEqual([5, 5]);
    expect(allocate(5, [])).toEqual([]);
    expect(allocate(0, [3, 4])).toEqual([0, 0]);
  });
  it("handles negative totals symmetrically", () => {
    expect(allocate(-100, [1, 1, 1])).toEqual([-34, -33, -33]);
  });
  it("property: parts sum exactly to total and never differ from the exact share by >= 1", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -1_000_000_000, max: 1_000_000_000 }),
        fc.array(fc.integer({ min: 0, max: 1_000_000 }), { minLength: 1, maxLength: 12 }),
        (total, weights) => {
          const parts = allocate(total, weights);
          expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
          const sumW = weights.reduce((a, b) => a + b, 0);
          if (sumW > 0) {
            weights.forEach((w, i) => {
              expect(Math.abs(parts[i]! - (total * w) / sumW)).toBeLessThan(1);
            });
          }
        },
      ),
    );
  });
});

describe("formatting and parsing", () => {
  it("converts minor units to major units by each currency's exponent", () => {
    expect(toMajor(123_456, "USD")).toBe(1234.56);
    expect(toMajor(-5, "GBP")).toBe(-0.05);
    expect(toMajor(54_000, "JPY")).toBe(54_000);
  });

  it("formats USD, EUR, GBP, JPY from minor units without floats", () => {
    expect(formatMoney(123_456, "USD")).toBe("$1,234.56");
    expect(formatMoney(-5, "USD")).toBe("-$0.05");
    expect(formatMoney(100, "EUR")).toBe("€1.00");
    expect(formatMoney(100_000, "GBP")).toBe("£1,000.00");
    expect(formatMoney(1_234, "JPY")).toBe("¥1,234");
  });
  it("formatBps", () => {
    expect(formatBps(7_222)).toBe("72.2%");
    expect(formatBps(-2_000)).toBe("-20.0%");
    expect(formatBps(null)).toBe("n/a");
  });
  it("parseMajor", () => {
    expect(parseMajor("1,234.5", "USD")).toBe(123_450);
    expect(parseMajor("0.05", "USD")).toBe(5);
    expect(parseMajor("1.234", "USD")).toBeNull();
    expect(parseMajor("12", "JPY")).toBe(12);
    expect(parseMajor("abc", "USD")).toBeNull();
    expect(parseMajor("-3.10", "EUR")).toBe(-310);
  });
  it("fromUsdMinor uses the fixed demo rates", () => {
    expect(fromUsdMinor(10_000, "USD")).toBe(10_000);
    expect(fromUsdMinor(10_000, "EUR")).toBe(9_200);
    expect(fromUsdMinor(10_000, "GBP")).toBe(7_900);
    expect(fromUsdMinor(100, "JPY")).toBe(150);
  });
});
