import { describe, expect, it } from "vitest";
import {
  deepestDiscountBps,
  deepestPeriodIndex,
  discountSummary,
  exceedsLimit,
} from "@/lib/orders/approval";
import type { OrderLine } from "@/lib/orders/types";

const line = (adjust: OrderLine["adjust"]) => ({ adjust }) as OrderLine;

describe("effective discount on a line", () => {
  it("is the flat discount when there are no period discounts", () => {
    expect(deepestDiscountBps(line({ discountBps: 1500 }))).toBe(1500);
    expect(deepestPeriodIndex(line({ discountBps: 1500 }))).toBe(-1);
    expect(discountSummary(line({ discountBps: 1500 }))).toBe("15%");
  });
  it("finds the deepest period discount", () => {
    const l = line({ periodDiscountBps: [0, 1000, 2500] });
    expect(deepestDiscountBps(l)).toBe(2500);
    expect(deepestPeriodIndex(l)).toBe(2);
    expect(discountSummary(l)).toBe("0 / 10 / 25%");
    expect(exceedsLimit(l)).toBe(true);
  });
  it("stacks the line discount and a period discount", () => {
    const l = line({ discountBps: 1500, periodDiscountBps: [0, 1500] });
    expect(deepestDiscountBps(l)).toBe(2775);
    expect(exceedsLimit(l)).toBe(true);
    expect(discountSummary(l)).toBe("15% + 0 / 15%");
  });
  it("is empty with no discount", () => {
    expect(discountSummary(line(undefined))).toBe("");
    expect(exceedsLimit(line({ discountBps: 2000, periodDiscountBps: [0, 0] }))).toBe(false);
  });
});
