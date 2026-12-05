import { describe, expect, it } from "vitest";
import { getProduct, localizeProduct } from "@/lib/catalog";
import { priceLine, type PriceInput, type PricedLine } from "@/lib/pricing";

const price = (id: string, input: Partial<PriceInput> & { qty: number; termMonths: number }) =>
  priceLine(localizeProduct(getProduct(id)!, "USD"), "USD", { asOf: "2026-12-02", ...input });
const ok = (r: ReturnType<typeof price>): PricedLine => {
  if (!r.ok) throw new Error(r.errors.join("; "));
  return r;
};

describe("deal-desk adjustments", () => {
  const base = ok(price("pinecrest-analytics", { qty: 120, termMonths: 12 }));

  it("applies a negotiated discount after catalog discounts and records it in the trace", () => {
    const l = ok(
      price("pinecrest-analytics", {
        qty: 120,
        termMonths: 12,
        adjust: { discountBps: 1000, discountReason: "Competitive deal" },
      }),
    );
    expect(l.netTotalMinor).toBe(base.netTotalMinor - Math.round(base.netTotalMinor * 0.1));
    expect(l.steps.map((s) => s.id)).toEqual(["list", "volume", "discount", "net"]);
    expect(l.steps.find((s) => s.id === "discount")!.reason).toContain("Competitive deal");
    expect(l.warnings).toEqual([]);
  });

  it("flags a discount above the approval limit", () => {
    const l = ok(
      price("pinecrest-analytics", { qty: 120, termMonths: 12, adjust: { discountBps: 2500 } }),
    );
    expect(l.warnings.join(" ")).toMatch(/needs approval/);
  });

  it("replaces the renewal uplift, still honoring the catalog cap", () => {
    const def = ok(price("tidewell-vault", { qty: 5, termMonths: 48 }));
    const none = ok(
      price("tidewell-vault", { qty: 5, termMonths: 48, adjust: { upliftAnnualBps: 0 } }),
    );
    const high = ok(
      price("tidewell-vault", { qty: 5, termMonths: 48, adjust: { upliftAnnualBps: 1500 } }),
    );
    expect(none.netTotalMinor).toBeLessThan(def.netTotalMinor);
    expect(none.schedule.every((r) => r.unitListMinor === none.schedule[0]!.unitListMinor)).toBe(
      true,
    );
    expect(high.schedule.some((r) => r.capped)).toBe(true);
    expect(Math.max(...high.schedule.map((r) => r.unitListMinor))).toBeLessThanOrEqual(
      Math.round(high.schedule[0]!.unitListMinor * 1.15),
    );
  });

  it("replaces the ramp percentages and rejects the wrong number of years", () => {
    const def = ok(price("tidewell-growth", { qty: 200, termMonths: 36 }));
    const flat = ok(
      price("tidewell-growth", {
        qty: 200,
        termMonths: 36,
        adjust: { rampBps: [10000, 10000, 10000] },
      }),
    );
    expect(flat.netTotalMinor).toBeGreaterThan(def.netTotalMinor);
    expect(flat.schedule.map((r) => r.qty)).toEqual([200, 200, 200]);
    expect(
      price("tidewell-growth", { qty: 200, termMonths: 36, adjust: { rampBps: [5000] } }).ok,
    ).toBe(false);
  });

  it("without adjustments the price is unchanged", () => {
    expect(
      ok(price("pinecrest-analytics", { qty: 120, termMonths: 12, adjust: {} })).netTotalMinor,
    ).toBe(base.netTotalMinor);
  });
});

describe("ramp floor and schedule edits count toward approval (P2-8)", () => {
  const ramp = (rampBps: number[], discountBps?: number) =>
    price("tidewell-growth", {
      qty: 200,
      termMonths: 36,
      adjust: { rampBps, ...(discountBps ? { discountBps } : {}) },
    });

  it("each ramp period commits at least 10% of the full quantity", () => {
    const zero = ramp([0, 0, 0]);
    expect(zero.ok).toBe(false);
    if (!zero.ok)
      expect(zero.errors).toEqual([
        "Each ramp period must commit at least 10% of the full quantity",
      ]);
    expect(ramp([999, 7500, 10000]).ok).toBe(false);
    expect(ramp([1000, 7500, 10000]).ok).toBe(true);
  });

  it("a ramp below the catalog's is a discount, and past 20% it needs approval", () => {
    // catalog 50/75/100 lists $64,800; 10/10/10 lists $8,640: 86.67% below
    const l = ok(ramp([1000, 1000, 1000]));
    expect(l.scheduleDiscountBps).toBe(8667);
    expect(l.warnings.join(" ")).toMatch(/86\.67% discount needs approval/);
    expect(l.steps.find((s) => s.id === "ramp")!.reason).toContain(
      "$56,160.00 below the catalog schedule: counts as a 86.67% discount toward approval.",
    );
    // a small shortfall alone stays under the limit, but stacks with a manual discount
    const small = ok(ramp([4000, 7500, 10000]));
    expect(small.scheduleDiscountBps).toBe(445);
    expect(small.warnings).toEqual([]);
    expect(ok(ramp([4000, 7500, 10000], 1700)).warnings.join(" ")).toMatch(/needs approval/);
  });

  it("the catalog ramp, any period length of it, and a ramp above it are not discounts", () => {
    expect(ok(price("tidewell-growth", { qty: 200, termMonths: 36 })).scheduleDiscountBps).toBe(
      undefined,
    );
    expect(ok(ramp([5000, 7500, 10000])).scheduleDiscountBps).toBe(undefined);
    expect(ok(ramp([10000, 10000, 10000])).scheduleDiscountBps).toBe(undefined);
    const quarterly = ok(
      price("tidewell-growth", {
        qty: 200,
        termMonths: 36,
        adjust: {
          rampPeriod: "quarterly",
          rampBps: [...Array(4).fill(5000), ...Array(4).fill(7500), ...Array(4).fill(10000)],
        },
      }),
    );
    expect(quarterly.scheduleDiscountBps).toBe(undefined);
  });

  it("savings are measured from the catalog schedule when an edit falls below it", () => {
    const catalog = ok(ramp([5000, 7500, 10000]));
    const below = ok(ramp([1000, 1000, 1000]));
    expect(below.scheduledListMinor).toBe(catalog.scheduledListMinor);
    expect(below.scheduledListMinor! - below.netTotalMinor).toBe(5_616_000);
    const above = ok(ramp([10000, 10000, 10000]));
    expect(above.scheduledListMinor).toBe(above.netTotalMinor);
    expect(above.scheduledListMinor).toBeGreaterThan(catalog.scheduledListMinor!);
  });

  it("a lower uplift is a discount from the catalog uplift", () => {
    // 8% catalog uplift over 48 months lists $197,100; none lists $180,000: 8.68% below
    const none = ok(
      price("tidewell-vault", { qty: 5, termMonths: 48, adjust: { upliftAnnualBps: 0 } }),
    );
    expect(none.scheduleDiscountBps).toBe(868);
    expect(none.warnings).toEqual([]);
    const stacked = ok(
      price("tidewell-vault", {
        qty: 5,
        termMonths: 48,
        adjust: { upliftAnnualBps: 0, discountBps: 1500 },
      }),
    );
    expect(stacked.warnings.join(" ")).toMatch(/22\.38% discount needs approval/);
    expect(
      ok(price("tidewell-vault", { qty: 5, termMonths: 48, adjust: { upliftAnnualBps: 1200 } }))
        .scheduleDiscountBps,
    ).toBe(undefined);
  });

  it("the order's approval reads the schedule shortfall", async () => {
    const { deepestDiscountBps, exceedsLimit } = await import("@/lib/orders/approval");
    const pricing = ok(ramp([1000, 1000, 1000]));
    const line = { adjust: { rampBps: [1000, 1000, 1000] }, pricing } as never;
    expect(deepestDiscountBps(line)).toBe(8667);
    expect(exceedsLimit(line)).toBe(true);
  });
});
