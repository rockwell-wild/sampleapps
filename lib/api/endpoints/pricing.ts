import "server-only";
import { z } from "zod";
import { ACCOUNT_CURRENCIES, type Account } from "@/lib/accounts/schema";
import { ApiError, notFound } from "@/lib/api/errors";
import { defineEndpoint, json } from "@/lib/api/endpoint";
import { getProduct } from "@/lib/catalog";
import { getRecord, todayIso } from "@/lib/data/records";
import { priceProductById } from "@/lib/pricing";
import { adjustSchema, lineInputSchema } from "./schemas";
import { idPattern } from "@/lib/ids";
import { pricedLine } from "@/lib/api/responses/commerce";

export const quoteLine = defineEndpoint({
  name: "pricing.quote",
  method: "POST",
  path: "/api/v1/pricing/quote",
  output: pricedLine,
  input: lineInputSchema.extend({
    adjust: adjustSchema.optional(),
    accountId: z.string().regex(idPattern("acc")).optional(),
    currency: z.enum(ACCOUNT_CURRENCIES).optional(),
    asOf: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
  }),
  async run(ctx, input) {
    if (!getProduct(input.productId)) throw notFound("Product");
    let currency = input.currency ?? "USD";
    let customerType = input.customerType ?? "existing";
    if (input.accountId) {
      const a = await getRecord<Account>(ctx, "account", input.accountId);
      if (!a) throw notFound("Account");
      currency = a.currency;
      customerType = input.customerType ?? a.customerType;
    }
    const result = priceProductById(input.productId, currency, {
      qty: input.qty,
      termMonths: input.termMonths,
      selection: input.selection,
      customerType,
      asOf: input.asOf ?? todayIso(),
      adjust: input.adjust,
    });
    if (!result) throw notFound("Product");
    if (!result.ok) {
      throw new ApiError(422, "invalid_configuration", "The requested line is not valid", {
        errors: result.errors,
        violations: result.violations,
      });
    }
    return json(result);
  },
});
