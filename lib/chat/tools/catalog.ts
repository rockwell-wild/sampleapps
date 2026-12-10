import "server-only";
import { tool } from "ai";
import { z } from "zod";
import { configureProduct, getProductEndpoint, listProducts } from "@/lib/api/endpoints/catalog";
import { quoteLine } from "@/lib/api/endpoints/pricing";
import { lineInputSchema } from "@/lib/api/endpoints/schemas";
import { getProduct } from "@/lib/catalog";
import { quoteCard, quoteView } from "../summarize";
import { type Kit, asId, type Body } from "./kit";

/** The product catalog: search, configure, price a line, read a product. */
export function catalogTools(k: Kit) {
  const { guarded, call } = k;
  return {
    search_catalog: tool({
      description:
        "Search the product catalog by keyword and optional category (Software, Services, Hardware, Support).",
      inputSchema: z.strictObject({
        query: z.string().trim().max(80).optional(),
        category: z.enum(["Software", "Services", "Hardware", "Support"]).optional(),
      }),
      execute: guarded(async (i: { query?: string; category?: string }) =>
        call<{ data: Body[] }>(listProducts, i, {}, (b) => ({
          data: b.data.slice(0, 15).map((p) => ({
            id: p.id,
            name: p.name,
            category: p.category,
            kind: p.kind,
            unit: p.unit,
            billing: p.billing,
          })),
        })),
      ),
    }),

    configure_product: tool({
      description:
        "Check a product configuration against its rules. Returns whether it is valid, violations, and why options are unavailable.",
      inputSchema: z.strictObject({
        productId: z.string().regex(/^[a-z0-9_-]{1,40}$/),
        qty: z.number().int().min(1).max(100_000),
        selection: z.record(z.string(), z.union([z.string(), z.array(z.string())])),
      }),
      execute: guarded(async (i: { productId: string; qty: number; selection: Body }) =>
        call<Body>(
          configureProduct,
          { qty: i.qty, selection: i.selection },
          { id: i.productId },
          (b) => ({ data: b }),
        ),
      ),
    }),

    price_line: tool({
      description:
        "Hypothetical what-if pricing only: price a product at a quantity and term the visitor gave, with the full explainable price trace. Does not change anything and does NOT read an existing order line: to explain an existing line or price, use get_order.",
      inputSchema: lineInputSchema.extend({ accountId: asId.account.optional() }),
      execute: guarded(async (i: z.infer<typeof lineInputSchema> & { accountId?: string }) =>
        call<import("@/lib/pricing/types").PricedLine>(quoteLine, i, {}, (r) => ({
          data: quoteView(r),
          card: quoteCard(r, getProduct(i.productId)?.name ?? i.productId),
        })),
      ),
    }),

    get_product: tool({
      description:
        "Read one catalog product's pricing rules summary (not its full configuration model).",
      inputSchema: z.strictObject({ productId: z.string().regex(/^[a-z0-9_-]{1,40}$/) }),
      execute: guarded(async (i: { productId: string }) =>
        call<Body>(getProductEndpoint, undefined, { id: i.productId }, (p) => ({
          data: {
            id: p.id,
            name: p.name,
            category: p.category,
            kind: p.kind,
            unit: p.unit,
            billing: p.billing,
            minQty: p.minQty,
            maxQty: p.maxQty,
            termOptions: p.termOptions,
            configurable: Boolean(p.config),
          },
        })),
      ),
    }),
  };
}
