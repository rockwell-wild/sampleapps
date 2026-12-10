import "server-only";
import { z } from "zod";
import { notFound } from "@/lib/api/errors";
import { defineEndpoint, json } from "@/lib/api/endpoint";
import { CATEGORIES, getProduct, searchProducts, type Category } from "@/lib/catalog";
import { evaluate } from "@/lib/rules";
import { selectionSchema } from "./schemas";
import { configureResult, product, productSummaries } from "@/lib/api/responses/commerce";

export const listProducts = defineEndpoint({
  name: "catalog.search",
  method: "GET",
  path: "/api/v1/catalog/products",
  output: productSummaries,
  input: z.strictObject({
    query: z.string().trim().max(80).optional(),
    category: z.enum(CATEGORIES as [Category, ...Category[]]).optional(),
  }),
  async run(_ctx, input) {
    const data = searchProducts(input.query ?? "", input.category).map((p) => ({
      id: p.id,
      sku: p.sku,
      name: p.name,
      category: p.category,
      kind: p.kind,
      description: p.description,
      unit: p.unit,
      billing: p.billing,
      listUnitMinor: p.listUnitMinor,
      flagship: p.flagship === true,
      currency: "USD" as const,
    }));
    return json({ data });
  },
});

export const getProductEndpoint = defineEndpoint({
  name: "catalog.get",
  method: "GET",
  path: "/api/v1/catalog/products/:id",
  output: product,
  async run(ctx) {
    const p = getProduct(ctx.params.id!);
    if (!p) throw notFound("Product");
    return json(p);
  },
});

/**
 * Evaluate a configuration against the product's rules. Returns whether it is valid, the
 * normalized selection (with auto-included options), every violation, and why options are disabled.
 */
export const configureProduct = defineEndpoint({
  name: "catalog.configure",
  method: "POST",
  path: "/api/v1/catalog/products/:id/configure",
  output: configureResult,
  input: z.strictObject({ qty: z.number().int().min(1).max(100_000), selection: selectionSchema }),
  async run(ctx, input) {
    const p = getProduct(ctx.params.id!);
    if (!p) throw notFound("Product");
    if (!p.config)
      return json({
        valid: true,
        configurable: false,
        normalized: {},
        violations: [],
        disabled: {},
      });
    const r = evaluate(p.config, input.selection, input.qty);
    const disabled: Record<string, string[]> = {};
    for (const [ref, st] of Object.entries(r.optionState))
      if (st.disabled && !st.selected) disabled[ref] = st.reasons;
    return json({
      valid: r.valid,
      configurable: true,
      normalized: r.normalized,
      violations: r.violations.map((v) => v.message),
      disabled,
    });
  },
});
