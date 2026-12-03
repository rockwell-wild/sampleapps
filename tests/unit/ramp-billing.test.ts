import { describe, expect, it } from "vitest";
import { getProduct } from "@/lib/catalog";
import { priceProductById } from "@/lib/pricing";
import type { PriceAdjust } from "@/lib/pricing/types";

const price = (adjust?: PriceAdjust, productId = "tidewell-growth", qty = 200, term = 36) => {
  const r = priceProductById(productId, "USD", {
    qty,
    termMonths: term,
    customerType: "existing",
    asOf: "2026-12-02",
    ...(adjust ? { adjust } : {}),
  });
  if (!r) throw new Error("no product");
  return r;
};
const ok = (r: ReturnType<typeof price>) => {
  if (!r.ok) throw new Error(r.errors.join("; "));
  return r;
};

describe("ramp periods", () => {
  it("yearly is unchanged and exposes periods that match the year schedule", () => {
    const base = ok(price());
    const yearly = ok(price({ rampPeriod: "yearly" }));
    expect(yearly.netTotalMinor).toBe(base.netTotalMinor);
    expect(yearly.periods).toHaveLength(3);
    expect(yearly.periods!.map((p) => p.netMinor)).toEqual(yearly.schedule.map((r) => r.netMinor));
  });

  it("quarterly and monthly ramps default each period to its year's share and keep totals consistent", () => {
    const yearly = ok(price());
    for (const [period, n] of [
      ["quarterly", 12],
      ["monthly", 36],
    ] as const) {
      const r = ok(price({ rampPeriod: period }));
      expect(r.periods).toHaveLength(n);
      // same shape as yearly, so the total is the same up to per-period rounding
      expect(Math.abs(r.netTotalMinor - yearly.netTotalMinor)).toBeLessThanOrEqual(n);
      expect(r.periods!.reduce((a, p) => a + p.netMinor, 0)).toBe(r.netTotalMinor);
      expect(r.schedule.reduce((a, s) => a + s.netMinor, 0)).toBe(r.netTotalMinor);
    }
  });

  it("a custom quarterly ramp changes quantity per quarter and price follows", () => {
    const flat = ok(price({ rampPeriod: "quarterly", rampBps: Array(12).fill(10_000) }));
    const base = ok(price());
    expect(flat.periods!.every((p) => p.qty === 200)).toBe(true);
    expect(flat.netTotalMinor).toBeGreaterThan(base.netTotalMinor);
    const wrong = price({ rampPeriod: "quarterly", rampBps: [5000, 7500, 10000] });
    expect(wrong.ok).toBe(false);
  });

  it("per-period discounts reduce only those periods, flag approval above 20%, and keep sums exact", () => {
    const none = ok(price({ rampPeriod: "quarterly" }));
    const disc = Array(12).fill(0);
    disc[11] = 2500;
    const r = ok(price({ rampPeriod: "quarterly", periodDiscountBps: disc }));
    expect(r.netTotalMinor).toBeLessThan(none.netTotalMinor);
    expect(r.periods![11]!.netMinor).toBeLessThan(none.periods![11]!.netMinor);
    expect(r.periods![0]!.netMinor).toBe(none.periods![0]!.netMinor);
    expect(r.periods!.reduce((a, p) => a + p.netMinor, 0)).toBe(r.netTotalMinor);
    expect(r.warnings.join(" ")).toContain("needs approval");
    expect(r.steps.some((s) => s.id === "period-discounts")).toBe(true);
  });

  it("a line discount stacked with a period discount can cross the approval limit", () => {
    const below = ok(price({ discountBps: 1500, periodDiscountBps: [0, 500, 0] }));
    expect(below.warnings.join(" ")).not.toContain("needs approval");
    const r = ok(price({ discountBps: 1500, periodDiscountBps: [0, 1500, 0] }));
    expect(r.warnings.join(" ")).toContain("27.75% discount needs approval");
  });

  it("rejects ramp options on products without a ramp, and bad lengths or values", () => {
    expect(price({ rampPeriod: "monthly" }, "pinecrest-analytics", 100, 12).ok).toBe(false);
    expect(price({ periodDiscountBps: [100] }, "pinecrest-analytics", 100, 12).ok).toBe(false);
    expect(price({ periodDiscountBps: [100, 100] }).ok).toBe(false);
    expect(price({ periodDiscountBps: [5000, 0, 0] }).ok).toBe(false);
    expect(getProduct("tidewell-growth")!.ramp).toBeDefined();
  });
});

describe("billing frequency", () => {
  it("annual and quarterly invoices both sum exactly to the net total", () => {
    for (const [pid, qty, term] of [
      ["pinecrest-analytics", 120, 12],
      ["pinecrest-analytics", 120, 36],
      ["tidewell-vault", 3, 36],
      ["tidewell-growth", 200, 36],
    ] as const) {
      for (const billing of ["annual", "quarterly"] as const) {
        const r = ok(price({ billing }, pid, qty, term));
        expect(r.invoices!.reduce((a, i) => a + i.amountMinor, 0)).toBe(r.netTotalMinor);
        expect(r.invoices).toHaveLength(billing === "annual" ? term / 12 : term / 3);
      }
    }
  });

  it("billing does not change the price, and one-time items are invoiced once", () => {
    const a = ok(price({ billing: "annual" }, "pinecrest-analytics", 120, 12));
    const q = ok(price({ billing: "quarterly" }, "pinecrest-analytics", 120, 12));
    expect(q.netTotalMinor).toBe(a.netTotalMinor);
    const hw = ok(price(undefined, "gateway-hub", 4, 0));
    expect(hw.invoices).toEqual([{ label: "On order", month: 0, amountMinor: hw.netTotalMinor }]);
    expect(price({ billing: "quarterly" }, "gateway-hub", 4, 0).ok).toBe(false);
  });

  it("a ramp invoices each period's net in the right quarter", () => {
    const r = ok(price({ billing: "quarterly" }));
    expect(r.invoices![0]!.label).toBe("Y1 Q1");
    // year 1 is ramped to 50%, so its quarterly invoices are smaller than year 3's
    expect(r.invoices![0]!.amountMinor).toBeLessThan(r.invoices![11]!.amountMinor);
  });
});
