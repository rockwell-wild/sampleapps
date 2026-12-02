import { z } from "zod";
import { CUSTOMER_TYPES } from "@/lib/accounts/schema";

const id = z.string().regex(/^[a-z0-9_-]{1,40}$/);

export const selectionSchema = z
  .record(
    z.string().regex(/^[a-z0-9_]{1,30}$/),
    z.union([z.string().max(30), z.array(z.string().max(30)).max(20)]),
  )
  .refine((r) => Object.keys(r).length <= 12, "Too many attributes");

export const lineInputSchema = z.strictObject({
  productId: id,
  qty: z.number().int().min(1).max(100_000),
  termMonths: z.number().int().min(0).max(120),
  selection: selectionSchema.optional(),
  customerType: z.enum(CUSTOMER_TYPES).optional(),
});

export type LineInput = z.infer<typeof lineInputSchema>;
