import { describe, expect, it } from "vitest";
import { generateAccountFields } from "@/lib/accounts/generate";
import type { Account } from "@/lib/accounts/schema";
import {
  fillTemplate,
  MSA_CLAUSES,
  UnresolvedVariableError,
  variablesIn,
} from "@/lib/contracts/clauses";
import { summarizeSelection, formatTerm } from "@/lib/contracts/summary";
import { contractVariables, generateContractDoc } from "@/lib/contracts/template";
import { getProduct } from "@/lib/catalog";
import { getTerm, OPTIONAL_TERMS, recommendedTermIds } from "@/lib/contracts/optional-terms";
import { docText, parseDoc } from "@/lib/editor/changes";
import type { Order, OrderLine } from "@/lib/orders/types";
import { priceProductById } from "@/lib/pricing";

const account: Account = {
  id: "acc_aaaaaaaa",
  seed: "t",
  rev: 1,
  createdAt: "2026-12-02T00:00:00Z",
  updatedAt: "2026-12-02T00:00:00Z",
  ...generateAccountFields("fixture"),
};

function line(
  productId: string,
  qty: number,
  termMonths: number,
  selection?: Record<string, string | string[]>,
): OrderLine {
  const p = getProduct(productId)!;
  const r = priceProductById(productId, account.currency, {
    qty,
    termMonths,
    selection,
    customerType: "existing",
    asOf: "2026-12-02",
  });
  if (!r || !r.ok) throw new Error("fixture");
  return {
    id: `ln_${productId}`,
    productId,
    productName: p.name,
    sku: p.sku,
    qty: r.qty,
    termMonths: r.termMonths,
    selection: r.selection,
    customerType: "existing",
    pricing: r,
    asOf: "2026-12-02",
    addedAt: "2026-12-02T00:00:00Z",
  };
}
const order = (lines: OrderLine[]): Order => ({
  id: "ord_aaaaaaaa",
  number: "ORD-0001",
  accountId: account.id,
  currency: account.currency,
  status: "draft",
  lines,
  rev: 1,
  createdAt: "2026-12-02T00:00:00Z",
  updatedAt: "2026-12-02T00:00:00Z",
});

describe("clause variables", () => {
  it("fills known variables and rejects unknown or empty ones loudly", () => {
    expect(fillTemplate("Hi {{a}} and {{ b }}", { a: "X", b: "Y" })).toBe("Hi X and Y");
    expect(() => fillTemplate("Hi {{a}} {{c}}", { a: "X" })).toThrow(UnresolvedVariableError);
    expect(() => fillTemplate("Hi {{a}}", { a: "" })).toThrow(/a/);
    try {
      fillTemplate("{{zeta}} {{alpha}}", {});
    } catch (e) {
      expect((e as UnresolvedVariableError).names).toEqual(["alpha", "zeta"]);
    }
  });
  it("every variable used by the clause library is provided by contractVariables", () => {
    const vars = contractVariables({
      account,
      order: order([line("pinecrest-analytics", 120, 12)]),
      effectiveDate: "2026-12-02",
    });
    const used = new Set(MSA_CLAUSES.flatMap((c) => c.body.flatMap(variablesIn)));
    for (const name of used) expect(vars[name], name).toBeTruthy();
  });
});

describe("contract generation", () => {
  const lines = [
    line("fernvale-platform", 120, 24, {
      edition: "pro",
      modules: ["analytics", "sso"],
      users: "m",
      support: "premium",
    }),
    line("tidewell-growth", 200, 36),
    line("tidewell-vault", 5, 48),
    line("marlowe-care", 250, 12),
    line("altis-desk", 4, 0, { size: "w150", top: "walnut", frame: "black", accessory: "none" }),
  ];
  const ord = order(lines);
  const doc = generateContractDoc({ account, order: ord, effectiveDate: "2026-12-02" });
  const node = parseDoc(doc);
  const text = docText(node);

  it("produces a document that is valid against the editor schema", () => {
    expect(node.childCount).toBeGreaterThan(20);
    expect(() => node.check()).not.toThrow();
  });

  it("contains the MSA clauses populated from the account and order, with no unresolved variables", () => {
    expect(text).toContain("Master Services Agreement");
    expect(text).toContain(account.name);
    expect(text).toContain(`payable ${account.paymentTerms}`);
    expect(text).toContain("continues for 4 years (48 months)");
    expect(text).toContain("[governing law and venue to be agreed by the parties]");
    expect(text).toContain("Limitation of Liability");
    expect(text).not.toMatch(/\{\{|\}\}/);
  });

  it("lists every configured line item with configuration, term, schedule and net price", () => {
    for (const l of lines) {
      expect(text).toContain(`${l.productName} (${l.sku})`);
    }
    expect(text).toContain(
      "Edition: Professional; Add-on modules: Analytics, Single sign-on; User tier: Medium (26 to 250); Support level: Premium",
    );
    expect(text).toContain("Year 1: 100 x"); // ramp schedule
    expect(text).toContain("(cap applied)"); // uplift cap
    expect(text).toContain("Effective after rebate:"); // rebate line
    expect(text).toContain("One-time"); // desk
    expect(text).toContain("3 years (36 months)");
  });

  it("totals match the sum of line net prices", () => {
    const sum = lines.reduce((a, l) => a + l.pricing.netTotalMinor, 0);
    const fmt = new Intl.NumberFormat("en-US").format(Math.floor(sum / 100));
    expect(text).toContain(`Total net fees:`);
    expect(text).toContain(fmt);
  });

  it("is deterministic", () => {
    expect(generateContractDoc({ account, order: ord, effectiveDate: "2026-12-02" })).toEqual(doc);
  });

  it("handles one-time-only orders and single lines", () => {
    const d = parseDoc(
      generateContractDoc({
        account,
        order: order([line("gateway-hub", 2, 0)]),
        effectiveDate: "2026-12-02",
      }),
    );
    expect(docText(d)).toContain("continues for the period required to deliver the services");
  });
});

describe("summaries", () => {
  it("summarizes and formats", () => {
    expect(summarizeSelection(getProduct("pinecrest-analytics")!, undefined)).toBe(
      "Standard configuration",
    );
    expect(formatTerm(0)).toBe("One-time");
    expect(formatTerm(12)).toBe("1 year (12 months)");
    expect(formatTerm(18)).toBe("18 months");
  });
});

describe("optional terms", () => {
  const ord = order([line("marlowe-care", 250, 12)]);
  const base = docText(
    parseDoc(generateContractDoc({ account, order: ord, effectiveDate: "2026-12-02" })),
  );
  const gen = (terms?: string[]) =>
    docText(
      parseDoc(generateContractDoc({ account, order: ord, effectiveDate: "2026-12-02", terms })),
    );

  it("every optional term fills with the standard variables", () => {
    expect(() => gen(OPTIONAL_TERMS.map((t) => t.id))).not.toThrow();
  });
  it("inserts only the chosen terms and leaves the base document unchanged otherwise", () => {
    expect(gen([])).toBe(base);
    const withTerms = gen(["sla", "force-majeure"]);
    expect(withTerms).toContain(getTerm("sla")!.title);
    expect(withTerms).toContain(getTerm("force-majeure")!.title);
    expect(withTerms).not.toContain(getTerm("insurance")!.title);
    expect(base).not.toContain(getTerm("sla")!.title);
  });
  it("dedupes, ignores unknown ids and keeps the given order", () => {
    const t = gen(["sla", "sla", "bogus", "insurance"]);
    expect(t.split(getTerm("sla")!.title).length).toBe(2);
    expect(t.indexOf(getTerm("sla")!.title)).toBeLessThan(t.indexOf(getTerm("insurance")!.title));
  });
  it("recommends terms from the order's products", () => {
    const rec = recommendedTermIds(ord);
    expect(rec.length).toBeGreaterThan(0);
    for (const id of rec) expect(getTerm(id)).toBeDefined();
  });
});
