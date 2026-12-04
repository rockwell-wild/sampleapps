import { describe, expect, it } from "vitest";
import { currentOutcome, whatIf } from "@/lib/orders/deal-health";
import { priceProductById } from "@/lib/pricing";
import type { Order, OrderLine } from "@/lib/orders/types";

function lineFor(productId: string, qty: number, termMonths: number): OrderLine {
  const input = { qty, termMonths, customerType: "existing" as const, asOf: "2026-12-03" };
  const r = priceProductById(productId, "USD", input);
  if (!r || !r.ok) throw new Error("bad fixture");
  return {
    id: `lin_${productId}`,
    productId,
    productName: productId,
    sku: productId,
    qty,
    termMonths,
    customerType: "existing",
    pricing: r,
    asOf: input.asOf,
    addedAt: "2026-12-03T00:00:00.000Z",
  };
}
const order = (lines: OrderLine[]): Order =>
  ({
    id: "ord_aaaaaaaa",
    currency: "USD",
    status: "draft",
    lines,
    approvals: [],
  }) as unknown as Order;

describe("deal health", () => {
  const o = order([lineFor("pinecrest-analytics", 120, 12)]);

  it("a zero discount matches the order as it stands", () => {
    const now = currentOutcome(o);
    const same = whatIf(o, 0)!;
    expect(same.netMinor).toBe(now.netMinor);
    expect(same.path).toBe("none");
  });

  it("deeper discounts lower the net and the margin, and climb the approval path", () => {
    const at = (b: number) => whatIf(o, b)!;
    expect(at(1500).netMinor).toBeLessThan(at(500).netMinor);
    expect(at(1500).marginBps!).toBeLessThan(at(500).marginBps!);
    expect(at(500).path).toBe("none");
    expect(at(1000).path).toBe("review");
    expect(at(1500).path).toBe("review");
    expect(at(2500).path).toBe("approval");
    expect(at(1500).reasons.join(" ")).toMatch(/discount/i);
  });

  it("cannot preview a line whose product is gone", () => {
    const bad = order([{ ...o.lines[0]!, productId: "nope" }]);
    expect(whatIf(bad, 500)).toBeNull();
  });
});
