import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { getProduct, localizeProduct, PRODUCTS } from "@/lib/catalog";
import type { Currency } from "@/lib/money";
import { priceLine, type PriceInput, type PricedLine } from "@/lib/pricing";
import { listOf } from "@/lib/pricing/list";

const AS_OF = "2026-12-02";
const price = (
  id: string,
  input: Partial<PriceInput> & { qty: number; termMonths: number },
  currency: Currency = "USD",
) => {
  const p = localizeProduct(getProduct(id)!, currency);
  return priceLine(p, currency, { asOf: AS_OF, ...input });
};
const ok = (r: ReturnType<typeof price>): PricedLine => {
  if (!r.ok) throw new Error(`expected ok, got: ${r.errors.join("; ")}`);
  return r;
};
const step = (l: PricedLine, id: string) => l.steps.find((s) => s.id === id)!;

describe("standalone + volume discount (waterfall a)", () => {
  it("120 seats x 12 months: 10% tier", () => {
    const l = ok(price("pinecrest-analytics", { qty: 120, termMonths: 12 }));
    expect(l.grossListMinor).toBe(1_152_000);
    expect(step(l, "volume").deltaMinor).toBe(-115_200);
    expect(l.netTotalMinor).toBe(1_036_800);
    expect(l.costTotalMinor).toBe(288_000);
    expect(l.marginBps).toBe(7_222);
    expect(l.steps.map((s) => s.id)).toEqual(["list", "volume", "net"]);
    expect(step(l, "volume").reason).toMatch(/Tier 100\+/);
    expect(step(l, "volume").reason).toMatch(/Next tier: 500\+ for 15%/);
  });

  it("tier boundaries are inclusive", () => {
    const at = (q: number) =>
      step(ok(price("pinecrest-analytics", { qty: q, termMonths: 12 })), "volume");
    expect(at(24).applied).toBe(false);
    expect(at(24).reason).toMatch(/First tier: 25\+/);
    expect(at(25).applied).toBe(true);
    expect(at(25).label).toMatch(/5%/);
    expect(at(99).label).toMatch(/5%/);
    expect(at(100).label).toMatch(/10%/);
    expect(at(500).label).toMatch(/15%/);
  });

  it("prorates partial years when the product allows free terms (1 to 60 months)", () => {
    const base = localizeProduct(getProduct("pinecrest-analytics")!, "USD");
    const p = { ...base, termOptions: undefined };
    const at = (m: number) => priceLine(p, "USD", { qty: 10, termMonths: m, asOf: AS_OF });
    const six = at(6);
    expect(six.ok && six.grossListMinor).toBe(48_000); // 9600 * 10 * 6/12
    const seven = at(7);
    expect(seven.ok && seven.grossListMinor).toBe(56_000); // 96000 * 7/12 = 56000 exactly
    expect(at(0).ok).toBe(false);
    expect(at(61).ok).toBe(false);
  });

  it("one-time products ignore term", () => {
    const l = ok(price("edge-sensor-kit", { qty: 25, termMonths: 99 }));
    expect(l.termMonths).toBe(0);
    expect(l.grossListMinor).toBe(32_000 * 25);
    expect(step(l, "volume").deltaMinor).toBe(-40_000); // 5% of 800000
  });
});

describe("promotion with eligibility (waterfall b)", () => {
  it("applies the in-window, eligible promo and skips the expired one with a reason", () => {
    const l = ok(price("pinecrest-workflow", { qty: 40, termMonths: 12 }));
    expect(l.grossListMinor).toBe(288_000);
    expect(step(l, "promo:autumn_kickoff")).toMatchObject({ applied: false, deltaMinor: 0 });
    expect(step(l, "promo:autumn_kickoff").reason).toBe("Not applied: expired 2026-10-31");
    expect(step(l, "promo:winter_launch")).toMatchObject({ applied: true, deltaMinor: -43_200 });
    expect(l.netTotalMinor).toBe(244_800);
  });

  it("skips when ineligible (min qty) and explains", () => {
    const l = ok(price("pinecrest-workflow", { qty: 5, termMonths: 12 }));
    expect(step(l, "promo:winter_launch").applied).toBe(false);
    expect(step(l, "promo:winter_launch").reason).toBe(
      "Not applied: requires at least 10 users (you have 5)",
    );
    expect(l.netTotalMinor).toBe(l.grossListMinor);
  });

  it("date window boundaries are inclusive and the clock is injected", () => {
    const at = (asOf: string) =>
      step(
        ok(price("pinecrest-workflow", { qty: 40, termMonths: 12, asOf })),
        "promo:winter_launch",
      );
    expect(at("2026-11-14")).toMatchObject({ applied: false });
    expect(at("2026-11-14").reason).toBe("Not applied: starts 2026-11-15");
    expect(at("2026-11-15").applied).toBe(true);
    expect(at("2027-01-31").applied).toBe(true);
    expect(at("2027-02-01").reason).toBe("Not applied: expired 2027-01-31");
    const autumn = (asOf: string) =>
      step(
        ok(price("pinecrest-workflow", { qty: 40, termMonths: 12, asOf })),
        "promo:autumn_kickoff",
      );
    expect(autumn("2026-10-31").applied).toBe(true);
    expect(autumn("2026-11-01").applied).toBe(false);
  });

  it("stacks sequentially on the running total", () => {
    const l = ok(price("pinecrest-workflow", { qty: 40, termMonths: 12, asOf: "2026-10-15" }));
    // Only autumn is live on 2026-10-15 (winter has not started)
    expect(step(l, "promo:autumn_kickoff").deltaMinor).toBe(-34_560);
    expect(step(l, "promo:winter_launch").applied).toBe(false);
  });

  it("rejects a malformed asOf", () => {
    const r = price("pinecrest-workflow", { qty: 40, termMonths: 12, asOf: "12/02/2026" });
    expect(r.ok).toBe(false);
  });
});

describe("rebate (waterfall c) and its edge cases", () => {
  it("earned: shown as effective net, net unchanged", () => {
    const l = ok(price("marlowe-care", { qty: 250, termMonths: 12 }));
    expect(l.netTotalMinor).toBe(6_000_000);
    expect(l.rebateMinor).toBe(240_000);
    expect(l.effectiveNetTotalMinor).toBe(5_760_000);
    expect(step(l, "net").runningMinor).toBe(6_000_000);
    expect(step(l, "rebate:loyalty").runningMinor).toBe(5_760_000);
  });

  it("one seat below the threshold earns nothing and says by how much", () => {
    const l = ok(price("marlowe-care", { qty: 208, termMonths: 12 }));
    expect(l.netTotalMinor).toBe(4_992_000);
    expect(l.rebateMinor).toBe(0);
    expect(step(l, "rebate:loyalty").applied).toBe(false);
    expect(step(l, "rebate:loyalty").reason).toContain("$80.00 below");
  });

  it("crossing the threshold earns the rebate on the WHOLE amount (cliff)", () => {
    const l = ok(price("marlowe-care", { qty: 209, termMonths: 12 }));
    expect(l.netTotalMinor).toBe(5_016_000);
    expect(l.rebateMinor).toBe(200_640);
    expect(l.effectiveNetTotalMinor).toBe(4_815_360);
    // Cliff: 209 seats nets LESS effective revenue than 208 seats at list.
    const below = ok(price("marlowe-care", { qty: 208, termMonths: 12 }));
    expect(l.effectiveNetTotalMinor).toBeLessThan(below.effectiveNetTotalMinor);
  });

  it("threshold is inclusive (net exactly at threshold)", () => {
    const p = { ...localizeProduct(getProduct("marlowe-care")!, "USD") };
    const exact = priceLine({ ...p, listUnitMinor: 5_000_000, minQty: 1 }, "USD", {
      qty: 1,
      termMonths: 12,
      asOf: AS_OF,
    });
    expect(exact.ok && exact.rebateMinor).toBe(200_000);
    const short = priceLine({ ...p, listUnitMinor: 4_999_999, minQty: 1 }, "USD", {
      qty: 1,
      termMonths: 12,
      asOf: AS_OF,
    });
    expect(short.ok && short.rebateMinor).toBe(0);
  });

  it("a multi-year term is measured per year against the annual threshold (P2-9)", () => {
    // 105 seats for 24 months is $50,400 in total but $25,200 a year: no rebate.
    const two = ok(price("marlowe-care", { qty: 105, termMonths: 24 }));
    expect(two.netTotalMinor).toBe(5_040_000);
    expect(two.rebateMinor).toBe(0);
    expect(step(two, "rebate:loyalty").reason).toBe(
      "Not earned: annual spend $25,200.00 ($50,400.00 over 24 months) is $24,800.00 below the $50,000.00 threshold.",
    );
    // 209 seats a year earns it in every term length, on the whole net.
    for (const termMonths of [12, 24, 36]) {
      const l = ok(price("marlowe-care", { qty: 209, termMonths }));
      expect(l.rebateMinor, String(termMonths)).toBe(Math.round(l.netTotalMinor * 0.04));
    }
    expect(
      step(ok(price("marlowe-care", { qty: 209, termMonths: 36 })), "rebate:loyalty").reason,
    ).toContain(
      "Annual spend $50,160.00 ($150,480.00 over 36 months) meets the $50,000.00 threshold.",
    );
    expect(ok(price("marlowe-care", { qty: 208, termMonths: 36 })).rebateMinor).toBe(0);
  });

  it("warns when the effective net falls below cost", () => {
    const p = { ...localizeProduct(getProduct("marlowe-care")!, "USD"), costUnitMinor: 23_500 };
    const r = priceLine(p, "USD", { qty: 250, termMonths: 12, asOf: AS_OF });
    expect(r.ok && r.warnings).toEqual(["Effective net after rebate is below cost."]);
  });
});

describe("ramp deal", () => {
  it("quantity ramp 50/75/100 over 3 years", () => {
    const l = ok(price("tidewell-growth", { qty: 200, termMonths: 36 }));
    expect(l.grossListMinor).toBe(8_640_000);
    expect(step(l, "ramp").deltaMinor).toBe(-2_160_000);
    expect(l.schedule.map((r) => [r.year, r.qty, r.listMinor])).toEqual([
      [1, 100, 1_440_000],
      [2, 150, 2_160_000],
      [3, 200, 2_880_000],
    ]);
    expect(l.netTotalMinor).toBe(6_480_000);
    expect(l.schedule.map((r) => r.netMinor)).toEqual([1_440_000, 2_160_000, 2_880_000]);
    expect(l.costTotalMinor).toBe(1_890_000); // cost follows ramped quantity
    expect(l.marginBps).toBe(7_083);
  });

  it("net allocation sums exactly even after discounts", () => {
    const l = ok(price("tidewell-growth", { qty: 501, termMonths: 36 })); // 5% volume tier on committed qty
    expect(l.schedule.reduce((a, r) => a + r.netMinor, 0)).toBe(l.netTotalMinor);
    expect(step(l, "volume").applied).toBe(true);
  });

  it("rounds ramped quantities half away from zero", () => {
    const l = ok(price("tidewell-growth", { qty: 21, termMonths: 36 }));
    expect(l.schedule.map((r) => r.qty)).toEqual([11 /* 10.5 */, 16 /* 15.75 */, 21]);
  });

  it("only allows the fixed 36-month term", () => {
    expect(price("tidewell-growth", { qty: 100, termMonths: 24 }).ok).toBe(false);
  });

  it("price ramp (synthetic product) keeps cost flat", () => {
    const base = localizeProduct(getProduct("tidewell-growth")!, "USD");
    const p = {
      ...base,
      ramp: {
        dimension: "price" as const,
        years: [
          { year: 1, bps: 8000 },
          { year: 2, bps: 9000 },
          { year: 3, bps: 10000 },
        ],
      },
    };
    const l = ok(priceLine(p, "USD", { qty: 100, termMonths: 36, asOf: AS_OF }));
    expect(l.schedule.map((r) => r.unitListMinor)).toEqual([11_520, 12_960, 14_400]);
    expect(l.costTotalMinor).toBe(4_200 * 100 * 3);
  });
});

describe("scheduled list: what savings are measured from (P2-10)", () => {
  it("an uplift line with no discount saves nothing, though its gross list is lower than net", () => {
    const l = ok(price("tidewell-vault", { qty: 5, termMonths: 48 }));
    expect(l.grossListMinor).toBeLessThan(l.netTotalMinor);
    expect(l.scheduledListMinor).toBe(l.netTotalMinor);
    expect(listOf(l) - l.netTotalMinor).toBe(0);
  });

  it("a ramp line's list is the ramped amount, and a discount saves from there", () => {
    const l = ok(price("tidewell-growth", { qty: 200, termMonths: 36 }));
    expect(l.scheduledListMinor).toBe(6_480_000);
    const d = ok(
      price("tidewell-growth", {
        qty: 200,
        termMonths: 36,
        adjust: { discountBps: 1000, discountReason: "Competitive" },
      }),
    );
    expect(listOf(d) - d.netTotalMinor).toBe(648_000);
  });

  it("equals the gross list without a schedule, and older stored lines fall back to it", () => {
    const l = ok(price("marlowe-care", { qty: 250, termMonths: 12 }));
    expect(l.scheduledListMinor).toBe(l.grossListMinor);
    expect(listOf({ grossListMinor: 123 })).toBe(123);
  });
});

describe("renewal uplift with cap", () => {
  it("48 months at 8% with a 15% cap: cap reached in year 3 and holds", () => {
    const l = ok(price("tidewell-vault", { qty: 5, termMonths: 48 }));
    expect(l.grossListMinor).toBe(18_000_000);
    expect(l.schedule.map((r) => r.listMinor)).toEqual([
      4_500_000, 4_860_000, 5_175_000, 5_175_000,
    ]);
    expect(l.schedule.map((r) => r.capped)).toEqual([false, false, true, true]);
    expect(l.schedule.map((r) => r.unitListMinor)).toEqual([
      900_000, 972_000, 1_035_000, 1_035_000,
    ]);
    expect(step(l, "uplift").deltaMinor).toBe(1_710_000);
    expect(step(l, "uplift").reason).toContain("Cap of 15% reached in year 3");
    expect(l.netTotalMinor).toBe(19_710_000);
    expect(l.costTotalMinor).toBe(270_000 * 5 * 4); // cost does not uplift
  });

  it("24 months: cap not reached", () => {
    const l = ok(price("tidewell-vault", { qty: 5, termMonths: 24 }));
    expect(l.schedule.map((r) => r.capped)).toEqual([false, false]);
    expect(step(l, "uplift").reason).not.toContain("reached");
  });

  it("uplift never exceeds the cap for any term", () => {
    for (const term of [24, 36, 48, 60]) {
      const l = ok(price("tidewell-vault", { qty: 1, termMonths: term }));
      for (const r of l.schedule) expect(r.unitListMinor).toBeLessThanOrEqual(1_035_000);
    }
  });
});

describe("configurable platform pricing", () => {
  it("prices edition, modules, tier and support as adders", () => {
    const l = ok(
      price("fernvale-platform", {
        qty: 120,
        termMonths: 12,
        selection: {
          edition: "pro",
          modules: ["analytics", "sso"],
          users: "m",
          support: "premium",
        },
      }),
    );
    expect(l.steps.map((s) => s.id)).toEqual([
      "list",
      "adder:edition:pro",
      "adder:modules:analytics",
      "adder:modules:sso",
      "adder:users:m",
      "adder:support:premium",
      "volume",
      "net",
    ]);
    expect(l.grossListMinor).toBe(1_680_000);
    expect(step(l, "volume").deltaMinor).toBe(-84_000);
    expect(l.netTotalMinor).toBe(1_596_000);
    expect(l.costTotalMinor).toBe(468_000);
    expect(l.marginBps).toBe(7_068);
  });

  it("flat adders do not scale with qty but do scale with term", () => {
    const l = ok(
      price("fernvale-platform", {
        qty: 300,
        termMonths: 24,
        selection: { edition: "enterprise", modules: ["sandbox"], users: "l", support: "standard" },
      }),
    );
    expect(step(l, "adder:modules:sandbox").deltaMinor).toBe(480_000 * 2);
  });

  it("waives included options but keeps them in the trace", () => {
    const l = ok(
      price("fernvale-platform", {
        qty: 300,
        termMonths: 12,
        selection: { edition: "enterprise", users: "l", modules: [], support: "standard" },
      }),
    );
    const audit = step(l, "adder:modules:audit");
    expect(audit).toMatchObject({ applied: false, deltaMinor: 0 });
    expect(audit.reason).toMatch(/Included/);
  });

  it("refuses to price an invalid configuration and returns every reason", () => {
    const r = price("fernvale-platform", {
      qty: 300,
      termMonths: 12,
      selection: { edition: "starter", modules: ["sso"], users: "m", support: "mission" },
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors).toEqual(
        expect.arrayContaining([
          "Single sign-on requires the Professional or Enterprise edition.",
          "Mission-critical support requires the Enterprise edition.",
          "Starter is limited to 100 users.",
          "The Medium tier covers 26 to 250 users.",
        ]),
      );
    }
  });

  it("every catalog sample is valid", () => {
    for (const p of PRODUCTS)
      for (const s of p.samples ?? []) {
        const r = priceLine(p, "USD", { ...s.input, asOf: AS_OF });
        expect(r.ok, `${p.id}/${s.id}: ${r.ok ? "" : r.errors.join("; ")}`).toBe(true);
      }
  });
});

describe("3D desk pricing", () => {
  it("adds option adders to a one-time line", () => {
    const l = ok(
      price("altis-desk", {
        qty: 12,
        termMonths: 0,
        selection: { size: "w180", top: "walnut", frame: "black", monitors: "one" },
      }),
    );
    // list 48000 + 12000 + 8000 + 0 + 9500 = 77500 per desk
    expect(l.grossListMinor).toBe(77_500 * 12);
    expect(step(l, "volume").deltaMinor).toBe(-27_900); // 3% of 930000
    expect(l.netTotalMinor).toBe(902_100);
  });
  it("refuses the tray on 120 cm", () => {
    const r = price("altis-desk", {
      qty: 1,
      termMonths: 0,
      selection: { size: "w120", top: "oak", frame: "black", features: ["cable_tray"] },
    });
    expect(r.ok).toBe(false);
  });
});

describe("validation", () => {
  it("rejects out-of-range or fractional quantity", () => {
    expect(price("gateway-hub", { qty: 0, termMonths: 0 }).ok).toBe(false);
    expect(price("gateway-hub", { qty: 201, termMonths: 0 }).ok).toBe(false);
    expect(price("gateway-hub", { qty: 1.5, termMonths: 0 }).ok).toBe(false);
  });
  it("rejects terms outside the allowed options", () => {
    expect(price("pinecrest-analytics", { qty: 10, termMonths: 18 }).ok).toBe(false);
    expect(price("compliance-reports", { qty: 1, termMonths: 60 }).ok).toBe(false);
  });
});

describe("currencies", () => {
  it("localizes catalog prices with the fixed demo rate", () => {
    const l = ok(price("pinecrest-analytics", { qty: 10, termMonths: 12 }, "EUR"));
    expect(l.currency).toBe("EUR");
    expect(l.grossListMinor).toBe(8_832 * 10); // 9600 * 0.92 = 8832
  });
});

describe("invariants (all products)", () => {
  const productArb = fc.constantFrom(...PRODUCTS);
  const currencyArb = fc.constantFrom<Currency>("USD", "EUR", "GBP");

  it("trace sums, schedule sums, integer-only, deterministic", () => {
    fc.assert(
      fc.property(
        productArb,
        currencyArb,
        fc.nat(),
        fc.nat(),
        fc.constantFrom("new", "existing"),
        fc.constantFrom("2026-01-15", "2026-10-01", "2026-12-02", "2027-01-31", "2028-01-01"),
        (product, currency, q, t, customerType, asOf) => {
          const qty = product.minQty + (q % (Math.min(product.maxQty, 3000) - product.minQty + 1));
          const termMonths =
            product.billing === "annual"
              ? product.termOptions
                ? product.termOptions[t % product.termOptions.length]!
                : 1 + (t % 60)
              : 0;
          const p = localizeProduct(product, currency);
          const input = {
            qty,
            termMonths,
            customerType: customerType as "new" | "existing",
            asOf,
            selection: product.defaultSelection,
          };
          const r = priceLine(p, currency, input);
          // Default selections can legitimately conflict with randomly chosen qty (tier rules). Those must fail cleanly.
          if (!r.ok) {
            expect(r.errors.length).toBeGreaterThan(0);
            return;
          }
          expect(priceLine(p, currency, input)).toEqual(r); // deterministic

          // Trace: running totals chain exactly.
          let prev = 0;
          for (const s of r.steps) {
            if (s.kind === "net") {
              expect(s.runningMinor).toBe(prev);
              expect(s.deltaMinor).toBe(0);
            } else {
              expect(s.runningMinor).toBe(prev + s.deltaMinor);
              prev = s.runningMinor;
            }
            if (!s.applied && s.kind !== "net") expect(s.deltaMinor).toBe(0);
            for (const n of [s.deltaMinor, s.runningMinor]) expect(Number.isInteger(n)).toBe(true);
          }
          const netStep = r.steps.find((s) => s.kind === "net")!;
          expect(netStep.runningMinor).toBe(r.netTotalMinor);
          expect(r.effectiveNetTotalMinor).toBe(r.netTotalMinor - r.rebateMinor);
          expect(r.netTotalMinor).toBeGreaterThan(0);
          expect(r.netTotalMinor).toBeLessThanOrEqual(
            Math.max(
              r.grossListMinor,
              r.steps.find((s) => s.kind === "ramp" || s.kind === "uplift")?.runningMinor ?? 0,
            ),
          );
          if (r.schedule.length)
            expect(r.schedule.reduce((a, x) => a + x.netMinor, 0)).toBe(r.netTotalMinor);
          for (const n of [r.grossListMinor, r.netTotalMinor, r.costTotalMinor, r.rebateMinor])
            expect(Number.isInteger(n)).toBe(true);
        },
      ),
      { numRuns: 400 },
    );
  });
});
