import { describe, expect, it } from "vitest";
import { getProduct, PRODUCTS, searchProducts, type Product } from "@/lib/catalog";
import {
  contractVariables,
  hasUsageCommitment,
  NO_USAGE_TERMS,
  USAGE_OVERAGE_TERMS,
} from "@/lib/contracts/template";
import { generateAccountFields } from "@/lib/accounts/generate";
import type { Account } from "@/lib/accounts/schema";
import type { Order, OrderLine } from "@/lib/orders/types";
import { sampleLines } from "@/lib/orders/sample-lines";
import { priceLine, type PriceInput, type PricedLine } from "@/lib/pricing";
import { listOf } from "@/lib/pricing/list";
import { evaluate, type Selection } from "@/lib/rules";

/** Inside the launch promotion's window, so the trace is the same whatever day the suite runs. */
const AS_OF = "2026-12-02";
const ASHGROVE = PRODUCTS.filter((p) => p.id.startsWith("ashgrove-"));
const product = (id: string): Product => {
  const p = getProduct(id);
  if (!p) throw new Error(`missing ${id}`);
  return p;
};

function priced(id: string, input: Omit<PriceInput, "asOf">): PricedLine {
  const r = priceLine(product(id), "USD", { ...input, asOf: AS_OF });
  if (!r.ok) throw new Error(`${id}: ${r.errors.join("; ")}`);
  return r;
}

const errorsOf = (id: string, input: Omit<PriceInput, "asOf">): string[] => {
  const r = priceLine(product(id), "USD", { ...input, asOf: AS_OF });
  return r.ok ? [] : r.errors;
};

/** Margin at list: before any tier, promotion or manual discount. */
const marginAtListBps = (l: PricedLine) =>
  Math.round(((listOf(l) - l.costTotalMinor) * 10_000) / listOf(l));

const step = (l: PricedLine, kind: string) => l.steps.find((s) => s.kind === kind);

const PLATFORM = "ashgrove-ai-platform";
const base: Selection = {
  edition: "team",
  model: "swift",
  deployment: "shared",
  data: "standard",
  modules: [],
};

describe("Ashgrove product line", () => {
  it("has the four products with the agreed SKUs, kinds and units", () => {
    expect(ASHGROVE.map((p) => [p.id, p.sku, p.category, p.kind, p.billing, p.unit])).toEqual([
      [PLATFORM, "AG-PLAT", "Software", "configurable", "annual", "token block (10M tokens)"],
      ["ashgrove-capacity", "AG-CAP", "Software", "ramp", "annual", "token block"],
      ["ashgrove-assistant", "AG-SEAT", "Software", "standalone", "annual", "user"],
      ["ashgrove-eval-sprint", "AG-EVAL", "Services", "standalone", "one_time", "engagement"],
    ]);
  });

  it("every preset is rules-valid at the default quantity and prices", () => {
    const p = product(PLATFORM);
    expect(p.presets?.map((x) => x.label)).toEqual([
      "Startup pilot",
      "Mid-market rollout",
      "Regulated enterprise",
    ]);
    for (const preset of p.presets ?? []) {
      const ev = evaluate(p.config!, preset.selection, p.defaultQty);
      expect(ev.violations, preset.id).toEqual([]);
      expect(ev.valid, preset.id).toBe(true);
      priced(PLATFORM, { qty: p.defaultQty, termMonths: 12, selection: preset.selection });
    }
    expect(evaluate(p.config!, p.defaultSelection!, p.defaultQty).valid).toBe(true);
  });

  it("keeps margin at list between 55% and 80% for every preset and sample", () => {
    for (const p of ASHGROVE) {
      const cases: Array<[string, Omit<PriceInput, "asOf">]> = [
        ...(p.samples ?? []).map((s) => [s.id, s.input] as [string, Omit<PriceInput, "asOf">]),
        ...(p.presets ?? []).map(
          (x) =>
            [
              x.id,
              { qty: p.defaultQty, termMonths: p.defaultTermMonths, selection: x.selection },
            ] as [string, Omit<PriceInput, "asOf">],
        ),
      ];
      expect(cases.length, p.id).toBeGreaterThan(0);
      for (const [id, input] of cases) {
        const m = marginAtListBps(priced(p.id, input));
        expect(m, `${p.id}/${id}`).toBeGreaterThanOrEqual(5500);
        expect(m, `${p.id}/${id}`).toBeLessThanOrEqual(8000);
      }
    }
  });

  it("each sample's price trace is stable", () => {
    const traces = Object.fromEntries(
      ASHGROVE.flatMap((p) =>
        (p.samples ?? []).map((s) => {
          const l = priced(p.id, s.input);
          return [
            `${p.id}/${s.id}`,
            {
              net: l.netTotalMinor,
              rebate: l.rebateMinor,
              effectiveNet: l.effectiveNetTotalMinor,
              cost: l.costTotalMinor,
              steps: l.steps.map(
                (x) => `${x.kind}:${x.id}:${x.applied ? "applied" : "skipped"}:${x.deltaMinor}`,
              ),
              schedule: l.schedule.map((r) => `${r.year}:${r.qty}:${r.netMinor}`),
            },
          ];
        }),
      ),
    );
    expect(traces).toMatchSnapshot();
  });
});

describe("Ashgrove AI Platform rules", () => {
  it("zero data retention and regional residency require Enterprise", () => {
    expect(
      errorsOf(PLATFORM, { qty: 50, termMonths: 12, selection: { ...base, data: "zdr" } }),
    ).toContain("Zero data retention requires the Enterprise edition.");
    expect(
      errorsOf(PLATFORM, {
        qty: 50,
        termMonths: 12,
        selection: { ...base, modules: ["residency"] },
      }),
    ).toContain("Regional data residency requires the Enterprise edition.");
  });

  it("Enterprise includes SSO and SCIM and waives its price", () => {
    const ent = { ...base, edition: "enterprise" };
    const l = priced(PLATFORM, { qty: 50, termMonths: 12, selection: ent });
    expect(l.selection?.modules).toContain("sso_scim");
    const withSso = priced(PLATFORM, {
      qty: 50,
      termMonths: 12,
      selection: { ...ent, modules: ["sso_scim"] },
    });
    expect(withSso.grossListMinor).toBe(l.grossListMinor);
    // On Team it is a paid module: a flat $6,000 a year.
    const team = priced(PLATFORM, { qty: 50, termMonths: 12, selection: base });
    const teamSso = priced(PLATFORM, {
      qty: 50,
      termMonths: 12,
      selection: { ...base, modules: ["sso_scim"] },
    });
    expect(teamSso.grossListMinor - team.grossListMinor).toBe(600_000);
  });

  it("Dedicated capacity requires Enterprise and at least 200 blocks", () => {
    const ded = { ...base, edition: "enterprise", deployment: "dedicated" };
    expect(errorsOf(PLATFORM, { qty: 199, termMonths: 12, selection: ded })).toContain(
      "Dedicated capacity requires at least 200 token blocks.",
    );
    expect(errorsOf(PLATFORM, { qty: 200, termMonths: 12, selection: ded })).toEqual([]);
    expect(
      errorsOf(PLATFORM, {
        qty: 300,
        termMonths: 12,
        selection: { ...base, deployment: "dedicated" },
      }),
    ).toContain("Dedicated capacity requires the Enterprise edition.");
  });

  it("Priority throughput is excluded with Dedicated capacity, with a reason on the option", () => {
    const ded = { ...base, edition: "enterprise", deployment: "dedicated" };
    expect(
      errorsOf(PLATFORM, {
        qty: 300,
        termMonths: 12,
        selection: { ...ded, modules: ["priority"] },
      }),
    ).toContain(
      "Priority throughput is not available with Dedicated capacity, which already reserves its own throughput.",
    );
    const state = evaluate(product(PLATFORM).config!, ded, 300).optionState["modules:priority"]!;
    expect(state.disabled).toBe(true);
    expect(state.reasons.join(" ")).toMatch(/Dedicated capacity/);
  });

  it("Team is limited to 100 blocks", () => {
    expect(errorsOf(PLATFORM, { qty: 100, termMonths: 12, selection: base })).toEqual([]);
    expect(errorsOf(PLATFORM, { qty: 101, termMonths: 12, selection: base })).toContain(
      "The Team edition is limited to 100 token blocks.",
    );
  });

  it("applies all-units volume tiers at 100, 500 and 2,000 blocks", () => {
    const ent = { ...base, edition: "enterprise" };
    const tier = (qty: number) =>
      step(priced(PLATFORM, { qty, termMonths: 12, selection: ent }), "volume");
    expect(tier(99)?.applied).toBe(false);
    for (const [qty, pct] of [
      [100, 5],
      [499, 5],
      [500, 10],
      [1999, 10],
      [2000, 15],
    ] as const) {
      const s = tier(qty)!;
      const l = priced(PLATFORM, { qty, termMonths: 12, selection: ent });
      expect(s.applied, String(qty)).toBe(true);
      // All units: the tier discounts the whole line, not only the units above the break.
      expect(-s.deltaMinor, String(qty)).toBe(Math.round((l.grossListMinor * pct) / 100));
    }
  });

  it("refuses an unsupported term instead of rounding it", () => {
    expect(errorsOf(PLATFORM, { qty: 50, termMonths: 18, selection: base }).length).toBeGreaterThan(
      0,
    );
  });
});

describe("Ashgrove Committed Capacity", () => {
  it("ramps 50%, 75% then 100% of the committed blocks over 36 months", () => {
    const l = priced("ashgrove-capacity", { qty: 400, termMonths: 36 });
    expect(l.schedule.map((r) => r.qty)).toEqual([200, 300, 400]);
    expect(l.schedule.reduce((a, r) => a + r.netMinor, 0)).toBe(l.netTotalMinor);
    expect(errorsOf("ashgrove-capacity", { qty: 400, termMonths: 24 }).length).toBeGreaterThan(0);
  });

  it("earns the rebate only when annual spend reaches $250,000 (a cliff on the whole net)", () => {
    const below = priced("ashgrove-capacity", { qty: 476, termMonths: 36 });
    const at = priced("ashgrove-capacity", { qty: 477, termMonths: 36 });
    expect(below.rebateMinor).toBe(0);
    expect(Math.floor(below.netTotalMinor / 3)).toBeLessThan(25_000_000);
    expect(Math.floor(at.netTotalMinor / 3)).toBeGreaterThanOrEqual(25_000_000);
    expect(at.rebateMinor).toBe(Math.round((at.netTotalMinor * 3) / 100));
    expect(at.effectiveNetTotalMinor).toBe(at.netTotalMinor - at.rebateMinor);
  });
});

describe("Ashgrove Assistant Seat", () => {
  const seat = "ashgrove-assistant";
  it("applies the launch promotion to new customers inside its window", () => {
    const l = priced(seat, { qty: 100, termMonths: 12, customerType: "new" });
    expect(step(l, "promo")?.applied).toBe(true);
  });

  it("skips it for existing customers and outside the window, with a reason", () => {
    const existing = priced(seat, { qty: 100, termMonths: 12, customerType: "existing" });
    const promo = step(existing, "promo")!;
    expect(promo.applied).toBe(false);
    expect(promo.reason).not.toBe("");
    const r = priceLine(product(seat), "USD", {
      qty: 100,
      termMonths: 12,
      customerType: "new",
      asOf: "2027-07-01",
    });
    expect(r.ok && step(r, "promo")?.applied).toBe(false);
  });

  it("has volume tiers at 50, 250 and 1,000 seats", () => {
    expect(product(seat).volumeTiers?.map((t) => t.minQty)).toEqual([50, 250, 1000]);
    expect(step(priced(seat, { qty: 49, termMonths: 12 }), "volume")?.applied).toBe(false);
    expect(step(priced(seat, { qty: 50, termMonths: 12 }), "volume")?.applied).toBe(true);
  });
});

describe("Ashgrove search aliases", () => {
  it("finds the products by the words buyers use", () => {
    expect(searchProducts("copilot").map((p) => p.id)).toEqual(["ashgrove-assistant"]);
    expect(searchProducts("LLM").map((p) => p.id)).toEqual(
      expect.arrayContaining(["ashgrove-ai-platform", "ashgrove-capacity", "ashgrove-assistant"]),
    );
    expect(searchProducts("tokens").map((p) => p.id)).toEqual(
      expect.arrayContaining(["ashgrove-ai-platform", "ashgrove-capacity"]),
    );
    expect(searchProducts("AI platform").map((p) => p.id)).toContain("ashgrove-ai-platform");
    expect(searchProducts("model").map((p) => p.id)).toContain("ashgrove-ai-platform");
  });
});

describe("usage above the commitment is a contract term, not a price", () => {
  const account: Account = {
    id: "acc_aaaaaaaa",
    seed: "t",
    rev: 1,
    createdAt: "2026-12-02T00:00:00Z",
    updatedAt: "2026-12-02T00:00:00Z",
    ...generateAccountFields("fixture"),
  };
  const line = (productId: string, qty: number, termMonths: number): OrderLine => {
    const p = product(productId);
    const pricing = priced(productId, { qty, termMonths, selection: p.defaultSelection });
    return {
      id: `ln_${productId}`,
      productId,
      productName: p.name,
      sku: p.sku,
      qty,
      termMonths,
      selection: pricing.selection,
      customerType: "existing",
      pricing,
      asOf: AS_OF,
      addedAt: "2026-12-02T00:00:00Z",
    };
  };
  const order = (lines: OrderLine[]): Order => ({
    id: "ord_aaaaaaaa",
    number: "ORD-0001",
    accountId: account.id,
    currency: "USD",
    status: "draft",
    lines,
    rev: 1,
    createdAt: "2026-12-02T00:00:00Z",
    updatedAt: "2026-12-02T00:00:00Z",
  });

  it("states overage at the then-current list rate only when a line is a usage commitment", () => {
    const committed = order([line(PLATFORM, 50, 12), line("ashgrove-assistant", 10, 12)]);
    const plain = order([line("ashgrove-assistant", 10, 12)]);
    expect(hasUsageCommitment(committed.lines)).toBe(true);
    expect(hasUsageCommitment(plain.lines)).toBe(false);
    const v = (o: Order) =>
      contractVariables({ account, order: o, effectiveDate: AS_OF }).usageTerms;
    expect(v(committed)).toBe(USAGE_OVERAGE_TERMS);
    expect(v(committed)).toMatch(/then-current list rate/);
    expect(v(plain)).toBe(NO_USAGE_TERMS);
  });

  it("marks only the token products as usage commitments", () => {
    expect(PRODUCTS.filter((p) => p.usageCommitted).map((p) => p.id)).toEqual([
      PLATFORM,
      "ashgrove-capacity",
    ]);
  });
});

describe("seed data", () => {
  it("does not pick Ashgrove products, so existing seeded orders stay the same", () => {
    for (const seed of ["a", "b", "c", "d"])
      for (const l of sampleLines(40, seed)) expect(l.productId).not.toMatch(/^ashgrove-/);
  });
});
