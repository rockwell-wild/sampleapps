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
