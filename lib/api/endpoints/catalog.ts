import "server-only";
import { z } from "zod";
import { notFound } from "@/lib/api/errors";
import { defineEndpoint, json } from "@/lib/api/endpoint";
import { CATEGORIES, getProduct, searchProducts, type Category } from "@/lib/catalog";

export const listProducts = defineEndpoint({
  name: "catalog.search",
  method: "GET",
  path: "/api/v1/catalog/products",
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
      currency: "USD" as const,
    }));
    return json({ data });
  },
});

export const getProductEndpoint = defineEndpoint({
  name: "catalog.get",
  method: "GET",
  path: "/api/v1/catalog/products/:id",
  async run(ctx) {
    const p = getProduct(ctx.params.id!);
    if (!p) throw notFound("Product");
    return json(p);
  },
});
