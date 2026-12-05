import { describe, expect, it } from "vitest";
import { computeDelta } from "@/lib/amendments/engine";
import type { AmendmentOp } from "@/lib/amendments/types";
import type { Asset } from "@/lib/assets/types";
import { getProduct, localizeProduct } from "@/lib/catalog";
import { addMonths } from "@/lib/dates";
import { priceLine } from "@/lib/pricing";

const TODAY = "2026-12-02";

function asset(
  productId: string,
  qty: number,
  termMonths: number,
  termStart: string,
  selection?: Record<string, string | string[]>,
  id = `ast_${productId}`,
): Asset {
  const p = localizeProduct(getProduct(productId)!, "USD");
  const r = priceLine(p, "USD", {
    qty,
    termMonths,
    selection,
    customerType: "existing",
    asOf: termStart,
  });
  if (!r.ok) throw new Error(r.errors.join());
  return {
    id,
    number: "AST-0001",
    accountId: "acc_a",
    orderId: "ord_a",
    contractId: "ctr_a",
    lineId: "ln_a",
    productId,
    productName: p.name,
    sku: p.sku,
    config: r.selection ?? null,
    configSummary: "",
    qty: r.qty,
    termMonths: r.termMonths,
    termStart,
    termEnd: termMonths ? addMonths(termStart, termMonths) : null,
    currency: "USD",
    netPriceMinor: r.netTotalMinor,
    customerType: "existing",
    status: "active",
    origin: { type: "order", id: "ord_a" },
    pricing: r,
    revisions: [],
    createdAt: termStart,
    updatedAt: termStart,
  };
}
const run = (assets: Asset[], ops: AmendmentOp[], effectiveDate = TODAY) =>
  computeDelta({ assets, ops, effectiveDate, currency: "USD", customerType: "existing" });
const ok = (r: ReturnType<typeof run>) => {
  if (!r.ok) throw new Error(r.errors.join("; "));
  return r.delta;
};

// 120 analytics seats, 12 months from 2026-07-02 to 2027-07-02 (365 days); 212 days remain on 2026-12-02.
const analytics = asset("pinecrest-analytics", 120, 12, "2026-07-02");

describe("fixture sanity", () => {
  it("analytics asset is $10,368.00 over 365 days with 212 remaining", () => {
    expect(analytics.netPriceMinor).toBe(1_036_800);
    expect(analytics.termEnd).toBe("2027-07-02");
  });
});

describe("remove (prorated credit)", () => {
  it("credits the unexpired fraction of the full-term net", () => {
    const d = ok(run([analytics], [{ op: "remove", assetId: analytics.id }]));
    // 1,036,800 x 212 / 365 = 602,196.16
    expect(d.removed[0]).toMatchObject({
      deltaMinor: -602_196,
      proration: { remainingDays: 212, totalDays: 365 },
      qtyBefore: 120,
      qtyAfter: 0,
    });
    expect(d.totalMinor).toBe(-602_196);
  });
  it("credits nothing extra at the term start, everything-ish at the end", () => {
    const start = ok(run([analytics], [{ op: "remove", assetId: analytics.id }], "2026-07-02"));
    expect(start.totalMinor).toBe(-1_036_800); // full term remaining
    const lastDay = ok(run([analytics], [{ op: "remove", assetId: analytics.id }], "2027-07-01"));
    expect(lastDay.totalMinor).toBe(-2_841); // 1 day: 1,036,800 / 365 = 2,840.55, rounds up
  });
  it("rejects an ended asset and an effective date before the start", () => {
    expect(run([analytics], [{ op: "remove", assetId: analytics.id }], "2027-07-02").ok).toBe(
      false,
    );
    expect(run([analytics], [{ op: "remove", assetId: analytics.id }], "2027-08-01").ok).toBe(
      false,
    );
    expect(run([analytics], [{ op: "remove", assetId: analytics.id }], "2026-06-01").ok).toBe(
      false,
    );
  });
});

describe("change quantity (prorated delta)", () => {
  it("120 to 150 seats crosses nothing new but changes the price", () => {
    const d = ok(run([analytics], [{ op: "changeQty", assetId: analytics.id, qty: 150 }]));
    // new net = 9600 x 150 = 1,440,000 less 10% tier = 1,296,000
    // (1,296,000 x 212 / 365) = 752,745.2 -> 752,745 ; old 602,196 ; delta 150,549
    expect(d.changed[0]).toMatchObject({ deltaMinor: 150_549, qtyBefore: 120, qtyAfter: 150 });
  });
  it("decreasing across a tier boundary is priced at the lower tier", () => {
    const d = ok(run([analytics], [{ op: "changeQty", assetId: analytics.id, qty: 90 }]));
    // 90 seats: 5% tier: 864,000 x 0.95 = 820,800 ; x 212/365 = 476,738.6 -> 476,739 ; delta = 476,739 - 602,196
    expect(d.changed[0]!.deltaMinor).toBe(-125_457);
  });
  it("rejects an unchanged quantity and out-of-range quantities", () => {
    expect(run([analytics], [{ op: "changeQty", assetId: analytics.id, qty: 120 }]).ok).toBe(false);
    expect(run([analytics], [{ op: "changeQty", assetId: analytics.id, qty: 0 }]).ok).toBe(false);
  });
});

describe("upgrade configuration", () => {
  const platform = asset("fernvale-platform", 120, 12, "2026-07-02", {
    edition: "pro",
    modules: [],
    users: "m",
    support: "standard",
  });
  it("reprices with the new selection for the remaining term", () => {
    const d = ok(
      run(
        [platform],
        [
          {
            op: "upgrade",
            assetId: platform.id,
            selection: { edition: "enterprise", modules: [], users: "m", support: "standard" },
          },
        ],
      ),
    );
    const p = localizeProduct(getProduct("fernvale-platform")!, "USD");
    const newNet = (
      priceLine(p, "USD", {
        qty: 120,
        termMonths: 12,
        selection: { edition: "enterprise", modules: [], users: "m", support: "standard" },
        customerType: "existing",
        asOf: "2026-07-02",
      }) as { netTotalMinor: number }
    ).netTotalMinor;
    expect(newNet).toBeGreaterThan(platform.netPriceMinor);
    const expected =
      Math.round((newNet * 212) / 365) - Math.round((platform.netPriceMinor * 212) / 365);
    expect(Math.abs(d.changed[0]!.deltaMinor - expected)).toBeLessThanOrEqual(1);
    expect(d.changed[0]!.description).toBe("Upgrade configuration");
  });
  it("refuses an invalid new configuration with the rule reasons", () => {
    const r = run(
      [platform],
      [
        {
          op: "upgrade",
          assetId: platform.id,
          selection: { edition: "starter", modules: ["sso"], users: "m", support: "standard" },
        },
      ],
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(" ")).toContain("Single sign-on requires");
  });
  it("only configurable products can be upgraded", () => {
    expect(
      run([analytics], [{ op: "upgrade", assetId: analytics.id, selection: { x: "y" } }]).ok,
    ).toBe(false);
  });
});

describe("add (co-term and full term)", () => {
  it("co-termed add: 12-month net x remaining days / 365", () => {
    const d = ok(
      run(
        [analytics],
        [{ op: "add", productId: "pinecrest-workflow", qty: 10, termMonths: 12, coTerm: true }],
      ),
    );
    // workflow 10 seats: 72,000 list, winter promo 15% -> 61,200 ; x 212 / 365 = 35,546.3
    expect(d.added[0]).toMatchObject({
      deltaMinor: 35_546,
      proration: { remainingDays: 212, totalDays: 365 },
      qtyAfter: 10,
    });
    expect(d.coTermEnd).toBe("2027-07-02");
  });
  it("non-co-termed add charges the full new term", () => {
    const d = ok(
      run(
        [analytics],
        [{ op: "add", productId: "pinecrest-workflow", qty: 10, termMonths: 12, coTerm: false }],
      ),
    );
    expect(d.added[0]).toMatchObject({ deltaMinor: 61_200, proration: null });
  });
  it("one-time items are added at full price", () => {
    const d = ok(
      run(
        [analytics],
        [{ op: "add", productId: "gateway-hub", qty: 2, termMonths: 0, coTerm: true }],
      ),
    );
    expect(d.added[0]).toMatchObject({ deltaMinor: 230_000, proration: null });
  });
  it("co-term requires an existing recurring term and a supported product", () => {
    const hw = asset("gateway-hub", 2, 0, "2026-07-02");
    expect(
      run(
        [hw],
        [{ op: "add", productId: "pinecrest-workflow", qty: 10, termMonths: 12, coTerm: true }],
      ).ok,
    ).toBe(false);
    const ramp = run(
      [analytics],
      [{ op: "add", productId: "tidewell-growth", qty: 100, termMonths: 36, coTerm: true }],
    );
    expect(ramp.ok).toBe(false);
    if (!ramp.ok) expect(ramp.errors[0]).toContain("fixed multi-year term");
  });
  it("co-term end is the latest recurring end across assets", () => {
    const longer = asset("pinecrest-analytics", 10, 36, "2026-07-02", undefined, "ast_long");
    expect(
      ok(
        run(
          [analytics, longer],
          [{ op: "add", productId: "pinecrest-workflow", qty: 10, termMonths: 12, coTerm: true }],
        ),
      ).coTermEnd,
    ).toBe("2029-07-02");
  });
});

describe("hardware", () => {
  const hw = asset("gateway-hub", 2, 0, "2026-07-02");
  it("quantity can increase (not prorated) but not decrease or be removed", () => {
    expect(
      ok(run([hw], [{ op: "changeQty", assetId: hw.id, qty: 5 }])).changed[0]!.deltaMinor,
    ).toBe(345_000); // 3 x 1150
    expect(run([hw], [{ op: "changeQty", assetId: hw.id, qty: 1 }]).ok).toBe(false);
    expect(run([hw], [{ op: "remove", assetId: hw.id }]).ok).toBe(false);
  });
});

describe("combined operations and validation", () => {
  it("groups added, removed, changed and totals them", () => {
    const hw = asset("gateway-hub", 2, 0, "2026-07-02");
    const d = ok(
      run(
        [analytics, hw],
        [
          { op: "add", productId: "pinecrest-workflow", qty: 10, termMonths: 12, coTerm: true },
          { op: "changeQty", assetId: analytics.id, qty: 150 },
          { op: "changeQty", assetId: hw.id, qty: 3 },
        ],
      ),
    );
    expect(d.added).toHaveLength(1);
    expect(d.changed).toHaveLength(2);
    expect(d.removed).toHaveLength(0);
    expect(d.totalMinor).toBe(35_546 + 150_549 + 115_000);
  });
  it("collects every error and refuses double edits of one asset", () => {
    const r = run(
      [analytics],
      [
        { op: "changeQty", assetId: analytics.id, qty: 150 },
        { op: "remove", assetId: analytics.id },
        { op: "remove", assetId: "ast_nope" },
        { op: "add", productId: "nope", qty: 1, termMonths: 12, coTerm: false },
      ],
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toHaveLength(3);
  });
  it("ignores removed assets and is deterministic", () => {
    const gone = { ...analytics, status: "removed" as const };
    expect(run([gone], [{ op: "remove", assetId: analytics.id }]).ok).toBe(false);
    expect(run([analytics], [{ op: "remove", assetId: analytics.id }])).toEqual(
      run([analytics], [{ op: "remove", assetId: analytics.id }]),
    );
  });
  it("an empty change list is a zero delta", () => {
    expect(ok(run([analytics], [])).totalMinor).toBe(0);
  });
});

describe("proration text", () => {
  it("reads naturally for partial and multi-year spans", async () => {
    const { prorationText } = await import("@/lib/amendments/format");
    expect(prorationText(null)).toBe("Not prorated");
    expect(prorationText({ remainingDays: 212, totalDays: 365 })).toBe("212 of 365 days");
    expect(prorationText({ remainingDays: 365, totalDays: 365 })).toBe("365 of 365 days");
    expect(prorationText({ remainingDays: 943, totalDays: 365 })).toBe(
      "943 days at the annual (365-day) rate",
    );
  });
});

describe("quantity changes keep the terms the asset was sold on (review finding P0-4)", () => {
  // 100 seats at 15% off, signed 2026-07-02; 212 of 365 days remain on 2026-12-02.
  const adjust = { discountBps: 1500, discountReason: "Competitive deal" };
  function discounted(): Asset {
    const a = asset("pinecrest-analytics", 100, 12, "2026-07-02");
    const p = localizeProduct(getProduct("pinecrest-analytics")!, "USD");
    const r = priceLine(p, "USD", {
      qty: 100,
      termMonths: 12,
      customerType: "existing",
      asOf: "2026-07-02",
      adjust,
    });
    if (!r.ok) throw new Error(r.errors.join());
    return { ...a, netPriceMinor: r.netTotalMinor, pricing: r, adjust, priceAsOf: "2026-07-02" };
  }

  it("one more seat costs one discounted seat for the remaining days", () => {
    const a = discounted();
    const d = ok(run([a], [{ op: "changeQty", assetId: a.id, qty: 101 }]));
    const oneSeat = a.netPriceMinor / 100;
    expect(d.totalMinor).toBeCloseTo((oneSeat * 212) / 365, -1);
    // Before the fix this was the whole asset repriced at list: about $1,382 instead of about $42.
    expect(d.totalMinor).toBeLessThan(10_000);
  });

  it("the new price on the ledger keeps the discount and says so in the trace", () => {
    const a = discounted();
    const r = run([a], [{ op: "changeQty", assetId: a.id, qty: 101 }]);
    if (!r.ok) throw new Error(r.errors.join());
    const plan = r.plans[0]!;
    if (plan.kind !== "update") throw new Error("expected an update");
    expect(plan.pricing.netTotalMinor).toBe(Math.round((a.netPriceMinor * 101) / 100));
    expect(plan.pricing.steps.map((s) => s.label)).toContain("Negotiated discount (15%)");
  });

  it("fewer seats are priced on the same terms (here dropping below the 100-seat volume tier)", () => {
    const a = discounted();
    const d = ok(run([a], [{ op: "changeQty", assetId: a.id, qty: 90 }]));
    const p = localizeProduct(getProduct("pinecrest-analytics")!, "USD");
    const at90 = priceLine(p, "USD", {
      qty: 90,
      termMonths: 12,
      customerType: "existing",
      asOf: "2026-07-02",
      adjust,
    });
    if (!at90.ok) throw new Error(at90.errors.join());
    expect(d.totalMinor).toBeCloseTo(((at90.netTotalMinor - a.netPriceMinor) * 212) / 365, -1);
  });

  it("an asset stored before its terms were kept carries the discount over from what was paid", () => {
    const a = discounted();
    const legacy: Asset = { ...a };
    delete legacy.adjust;
    delete legacy.priceAsOf;
    const r = run([legacy], [{ op: "changeQty", assetId: a.id, qty: 101 }]);
    if (!r.ok) throw new Error(r.errors.join());
    expect(r.delta.totalMinor).toBeCloseTo((a.netPriceMinor / 100) * (212 / 365), -1);
    const plan = r.plans[0]!;
    if (plan.kind !== "update") throw new Error("expected an update");
    expect(plan.pricing.steps.some((s) => s.reason?.includes("carried over"))).toBe(true);
  });

  it("an undiscounted legacy asset reprices at the catalog price, as before", () => {
    const d = ok(run([analytics], [{ op: "changeQty", assetId: analytics.id, qty: 121 }]));
    expect(d.totalMinor).toBeCloseTo(((analytics.netPriceMinor / 120) * 212) / 365, -1);
  });
});

describe("co-termed assets keep a consistent basis (review finding P1-6)", () => {
  // 10 workflow seats co-termed on 2026-12-02 to 2027-06-02 (182 days), priced for 12 months.
  const p = localizeProduct(getProduct("pinecrest-workflow")!, "USD");
  const price = (qty: number) => {
    const r = priceLine(p, "USD", {
      qty,
      termMonths: 12,
      customerType: "existing",
      asOf: TODAY,
    });
    if (!r.ok) throw new Error(r.errors.join());
    return r;
  };
  function coTermed(): Asset {
    const base = asset("pinecrest-workflow", 10, 12, TODAY, undefined, "ast_cot");
    const r = price(10);
    return {
      ...base,
      termEnd: "2027-06-02",
      pricing: r,
      netPriceMinor: Math.round((r.netTotalMinor * 182) / 365),
      netBasisDays: 365,
    };
  }

  it("adding stores the prorated amount as the asset's full-term net", () => {
    const r = run(
      [analytics],
      [{ op: "add", productId: "pinecrest-workflow", qty: 10, termMonths: 12, coTerm: true }],
    );
    if (!r.ok) throw new Error(r.errors.join());
    const plan = r.plans[0]!;
    if (plan.kind !== "add") throw new Error("expected an add");
    expect(plan.netMinor).toBe(r.delta.totalMinor);
    expect(plan.netBasisDays).toBe(365);
  });

  it("removing it on the day it started credits exactly what it cost", () => {
    const a = coTermed();
    const d = ok(run([a], [{ op: "remove", assetId: a.id }]));
    expect(d.totalMinor).toBe(-a.netPriceMinor);
  });

  it("doubling its quantity on the same day charges the co-termed price of the extra seats", () => {
    const a = coTermed();
    const r = run([a], [{ op: "changeQty", assetId: a.id, qty: 20 }]);
    if (!r.ok) throw new Error(r.errors.join());
    const expected = Math.round((price(20).netTotalMinor * 182) / 365) - a.netPriceMinor;
    expect(r.delta.totalMinor).toBe(expected);
    const plan = r.plans[0]!;
    if (plan.kind !== "update") throw new Error("expected an update");
    expect(plan.netMinor).toBe(Math.round((price(20).netTotalMinor * 182) / 365));
  });
});

describe("co-termed assets stored before netBasisDays", () => {
  it("are recognised by their term and credited on the co-termed amount", () => {
    const p = localizeProduct(getProduct("pinecrest-workflow")!, "USD");
    const r = priceLine(p, "USD", {
      qty: 10,
      termMonths: 12,
      customerType: "existing",
      asOf: TODAY,
    });
    if (!r.ok) throw new Error(r.errors.join());
    const legacy: Asset = {
      ...asset("pinecrest-workflow", 10, 12, TODAY, undefined, "ast_old"),
      termEnd: "2027-06-02",
      origin: { type: "amendment", id: "amd_a" },
      netPriceMinor: r.netTotalMinor, // what older code stored: the 12-month price
    };
    const d = ok(run([legacy], [{ op: "remove", assetId: legacy.id }]));
    expect(d.totalMinor).toBe(-Math.round((r.netTotalMinor * 182) / 365));
  });
});
