import "server-only";
import type { Account } from "@/lib/accounts/schema";
import { ApiError, notFound } from "@/lib/api/errors";
import { getProduct } from "@/lib/catalog";
import type { Contract } from "@/lib/contracts/types";
import { listRecords, newId, todayIso } from "@/lib/data/records";
import type { HandlerCtx } from "@/lib/api/endpoint";
import type { LineInput } from "@/lib/api/endpoints/schemas";
import { priceProductById, type PriceAdjust } from "@/lib/pricing";
import type { Order, OrderLine } from "./types";

/** Price a new line server-side (authoritative) and build the stored line. Throws a 422 with the reasons when invalid. */
export function buildLine(order: Order, account: Account, input: LineInput, at: string): OrderLine {
  const product = getProduct(input.productId);
  if (!product) throw notFound("Product");
  const customerType = input.customerType ?? account.customerType;
  const asOf = todayIso();
  const pricing = priceProductById(product.id, order.currency, {
    qty: input.qty,
    termMonths: input.termMonths,
    selection: input.selection,
    customerType,
    asOf,
  });
  if (!pricing || !pricing.ok) {
    throw new ApiError(
      422,
      "invalid_configuration",
      "The requested line is not valid",
      pricing && !pricing.ok
        ? { errors: pricing.errors, violations: pricing.violations }
        : undefined,
    );
  }
  // The rule-evaluation detail is only needed while configuring; leaving it out keeps big orders small.
  const { evaluation: _evaluation, ...stored } = pricing;
  void _evaluation;
  return {
    id: newId("ln"),
    productId: product.id,
    productName: product.name,
    sku: product.sku,
    qty: pricing.qty,
    termMonths: pricing.termMonths,
    selection: pricing.selection,
    customerType,
    pricing: stored,
    ...(input.group ? { group: input.group } : {}),
    asOf,
    addedAt: at,
  };
}

/** Reprice an existing line with new quantity, term or deal terms. Returns the updated line or the reasons it is invalid. */
export function repriceLine(
  order: Order,
  line: OrderLine,
  change: { qty?: number; termMonths?: number; adjust?: PriceAdjust | null },
): { ok: true; line: OrderLine } | { ok: false; errors: string[] } {
  const qty = change.qty ?? line.qty;
  const termMonths = change.termMonths ?? line.termMonths;
  const adjust = change.adjust === undefined ? line.adjust : (change.adjust ?? undefined);
  const hasAdjust = adjust && Object.keys(adjust).length > 0;
  const pricing = priceProductById(line.productId, order.currency, {
    qty,
    termMonths,
    selection: line.selection,
    customerType: line.customerType,
    asOf: line.asOf,
    adjust: hasAdjust ? adjust : undefined,
  });
  if (!pricing) return { ok: false, errors: ["Product not found"] };
  if (!pricing.ok) return { ok: false, errors: pricing.errors };
  const { evaluation: _evaluation, ...stored } = pricing;
  void _evaluation;
  const next: OrderLine = {
    ...line,
    qty: pricing.qty,
    termMonths: pricing.termMonths,
    pricing: stored,
  };
  if (hasAdjust) next.adjust = adjust;
  else delete next.adjust;
  return { ok: true, line: next };
}

/** Pricing is editable only while the order is a draft with no contract. */
export async function assertDraft(ctx: HandlerCtx, order: Order): Promise<void> {
  const hasContract = (await listRecords<Contract>(ctx, "contract")).some(
    (c) => c.orderId === order.id,
  );
  if (order.status !== "draft" || order.contractId || hasContract)
    throw new ApiError(409, "order_locked", "Pricing is locked once the order has a contract");
}
