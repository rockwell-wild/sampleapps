import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProductArt } from "@/components/q2c/product-art";
import { PRODUCTS } from "@/lib/catalog";

describe("product art", () => {
  const svg = (id: string, category: (typeof PRODUCTS)[number]["category"]) =>
    renderToStaticMarkup(<ProductArt productId={id} category={category} />);

  it("every catalog product has its own motif, so none falls back to a category default", () => {
    const seen = new Map<string, string>();
    for (const p of PRODUCTS) {
      const markup = svg(p.id, p.category);
      // The four category defaults reuse one product's motif, so they match their own fallback by design.
      const isDefault = [
        "fernvale-platform",
        "gateway-hub",
        "onboarding-workshop",
        "marlowe-care",
      ].includes(p.id);
      if (!isDefault) expect(markup, p.id).not.toBe(svg("does-not-exist", p.category));
      expect(seen.get(markup), `${p.id} duplicates ${seen.get(markup)}`).toBeUndefined();
      seen.set(markup, p.id);
    }
  });

  it("is decorative: hidden from assistive technology, no text, no external references", () => {
    const m = svg("fernvale-platform", "Software");
    expect(m).toContain('aria-hidden="true"');
    expect(m).not.toContain("<text");
    expect(m).not.toContain("href=");
  });

  it("an unknown product still renders a category default", () => {
    expect(svg("new-product", "Hardware")).toContain("<svg");
  });
});
