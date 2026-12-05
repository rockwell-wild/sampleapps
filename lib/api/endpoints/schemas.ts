import "@/lib/zod-config";
import { z } from "zod";
import { CUSTOMER_TYPES } from "@/lib/accounts/schema";
import { MAX_MANUAL_DISCOUNT_BPS, MAX_PERIODS, MAX_UPLIFT_BPS } from "@/lib/pricing/types";

const id = z.string().regex(/^[a-z0-9_-]{1,40}$/);

export const selectionSchema = z
  .record(
    z.string().regex(/^[a-z0-9_]{1,30}$/),
    z.union([z.string().max(30), z.array(z.string().max(30)).max(20)]),
  )
  .refine((r) => Object.keys(r).length <= 12, "Too many attributes");

export const groupName = z.string().trim().min(1).max(40);

export const lineInputSchema = z.strictObject({
  productId: id,
  qty: z.number().int().min(1).max(100_000),
  termMonths: z.number().int().min(0).max(120),
  selection: selectionSchema.optional(),
  customerType: z.enum(CUSTOMER_TYPES).optional(),
  /** Puts the line in a named group (for example a bundle). */
  group: groupName.optional(),
});

export const adjustSchema = z.strictObject({
  discountBps: z.number().int().min(0).max(MAX_MANUAL_DISCOUNT_BPS).optional(),
  discountReason: z.string().trim().max(120).optional(),
  upliftAnnualBps: z.number().int().min(0).max(MAX_UPLIFT_BPS).optional(),
  rampBps: z.array(z.number().int().min(0).max(10_000)).min(1).max(MAX_PERIODS).optional(),
  rampPeriod: z.enum(["monthly", "quarterly", "yearly"]).optional(),
  periodDiscountBps: z
    .array(z.number().int().min(0).max(MAX_MANUAL_DISCOUNT_BPS))
    .min(1)
    .max(MAX_PERIODS)
    .optional(),
  billing: z.enum(["annual", "quarterly"]).optional(),
});

export type LineInput = z.infer<typeof lineInputSchema>;
