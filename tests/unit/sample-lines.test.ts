import { describe, expect, it } from "vitest";
import { getProduct, localizeProduct } from "@/lib/catalog";
import { priceLine } from "@/lib/pricing";
import { sampleLines } from "@/lib/orders/sample-lines";

describe("sampleLines", () => {
  it("is deterministic per seed and differs across seeds", () => {
    expect(sampleLines(50, "a")).toEqual(sampleLines(50, "a"));
    expect(sampleLines(50, "a")).not.toEqual(sampleLines(50, "b"));
  });
  it("every generated line prices without error in every currency", () => {
    for (const c of ["USD", "EUR", "GBP", "JPY"] as const) {
      for (const l of sampleLines(300, `v-${c}`)) {
        const p = localizeProduct(getProduct(l.productId)!, c);
        const r = priceLine(p, c, { ...l, customerType: "existing", asOf: "2026-12-03" });
        if (!r.ok)
          throw new Error(`${l.productId} ${l.qty} ${l.termMonths} ${c}: ${r.errors.join("; ")}`);
      }
    }
  });
});
