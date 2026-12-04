import { describe, expect, it } from "vitest";
import { getProduct, localizeProduct, PRODUCTS, searchProducts } from "@/lib/catalog";
import { priceLine } from "@/lib/pricing";

const desk = getProduct("altis-desk")!;
const price = (id: string, qty: number, selection?: Record<string, string>, bps = 0) =>
  priceLine(localizeProduct(getProduct(id)!, "USD"), "USD", {
    qty,
    termMonths: 0,
    selection,
    customerType: "existing",
    asOf: "2026-12-03",
    ...(bps ? { adjust: { discountBps: bps, discountReason: "Workspace bundle" } } : {}),
  });

describe("workspace bundle", () => {
  it("recommends products that exist, with a reason, and a discount under the approval limit", () => {
    expect(desk.pairsWith?.map((p) => p.productId)).toEqual(["altis-chair", "altis-desk-mat"]);
    for (const p of desk.pairsWith!) {
      expect(getProduct(p.productId)).toBeDefined();
      expect(p.reason.length).toBeGreaterThan(10);
    }
    expect(desk.bundleDiscountBps).toBe(500);
    expect(desk.bundleDiscountBps!).toBeLessThanOrEqual(2000); // no approval needed
  });

  it("the chair color options include every desk frame color, so the match always works", () => {
    const frames = desk.config!.attributes.find((a) => a.id === "frame")!.options.map((o) => o.id);
    const colors = getProduct("altis-chair")!
      .config!.attributes.find((a) => a.id === "color")!
      .options.map((o) => o.id);
    for (const f of frames) expect(colors).toContain(f);
  });

  it("takes the bundle discount off the paired lines only, as a recorded manual discount", () => {
    const full = price("altis-desk-mat", 10);
    const deal = price("altis-desk-mat", 10, undefined, 500);
    expect(full.ok && deal.ok).toBe(true);
    if (!full.ok || !deal.ok) return;
    // 10 mats at $45 = $450 list; the volume tiers do not apply to the mat; 5% off = $22.50
    expect(full.netTotalMinor).toBe(45_000);
    expect(deal.netTotalMinor).toBe(42_750);
    expect(deal.steps.some((s) => /Workspace bundle/.test(JSON.stringify(s)))).toBe(true);
  });

  it("prices the chair by color, and the discount stacks after the volume tier", () => {
    const black = price("altis-chair", 10, { color: "black" });
    const navy = price("altis-chair", 10, { color: "navy" });
    if (!black.ok || !navy.ok) throw new Error("expected valid prices");
    expect(navy.grossListMinor - black.grossListMinor).toBe(1_500 * 10);
    const deal = price("altis-chair", 10, { color: "navy" }, 500);
    if (!deal.ok) throw new Error("expected a valid price");
    expect(deal.netTotalMinor).toBeLessThan(navy.netTotalMinor);
    expect(price("altis-chair", 10, { color: "pink" }).ok).toBe(false);
  });

  it("leads the catalog with the flagship and keeps the rest in order", () => {
    expect(PRODUCTS.filter((p) => p.flagship).map((p) => p.id)).toEqual(["altis-desk"]);
    const all = searchProducts("");
    expect(all[0]!.id).toBe("altis-desk");
    expect(all.slice(1).map((p) => p.id)).toEqual(
      PRODUCTS.filter((p) => !p.flagship).map((p) => p.id),
    );
    expect(searchProducts("chair").map((p) => p.id)).toEqual(["altis-chair"]);
  });
});
