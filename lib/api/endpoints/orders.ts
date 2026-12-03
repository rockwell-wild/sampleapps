import type { Contract } from "@/lib/contracts/types";
import "server-only";
import { z } from "zod";
import type { Account } from "@/lib/accounts/schema";
import { ApiError, notFound } from "@/lib/api/errors";
import { defineEndpoint, json } from "@/lib/api/endpoint";
import { getProduct } from "@/lib/catalog";
import { getRecord, listRecords, newId, putRecord, todayIso } from "@/lib/data/records";
import { MAX_LINES_PER_ORDER, type Order, type OrderLine } from "@/lib/orders/types";
import { priceProductById } from "@/lib/pricing";
import { adjustSchema, lineInputSchema } from "./schemas";

const now = () => new Date().toISOString();

export const listOrders = defineEndpoint({
  name: "orders.list",
  method: "GET",
  path: "/api/v1/orders",
  async run(ctx) {
    return json({ data: await listRecords<Order>(ctx, "order") });
  },
});

export const getOrder = defineEndpoint({
  name: "orders.get",
  method: "GET",
  path: "/api/v1/orders/:id",
  async run(ctx) {
    const o = await getRecord<Order>(ctx, "order", ctx.params.id!);
    if (!o) throw notFound("Order");
    return json(o);
  },
});

export const createOrder = defineEndpoint({
  name: "orders.create",
  method: "POST",
  path: "/api/v1/orders",
  input: z.strictObject({ accountId: z.string().regex(/^acc_[a-z0-9]{8}$/) }),
  async run(ctx, input) {
    const account = await getRecord<Account>(ctx, "account", input.accountId);
    if (!account) throw notFound("Account");
    const existing = await listRecords<Order>(ctx, "order");
    const t = now();
    const order: Order = {
      id: newId("ord"),
      number: `ORD-${String(existing.length + 1).padStart(4, "0")}`,
      accountId: account.id,
      currency: account.currency,
      status: "draft",
      lines: [],
      rev: 1,
      createdAt: t,
      updatedAt: t,
    };
    await putRecord(ctx, "order", order, true);
    return json(order, 201);
  },
});

/** Prices server-side (authoritative) and stores the full trace on the line. */
export const addOrderLine = defineEndpoint({
  name: "orders.addLine",
  method: "POST",
  path: "/api/v1/orders/:id/lines",
  input: lineInputSchema,
  async run(ctx, input) {
    const order = await getRecord<Order>(ctx, "order", ctx.params.id!);
    if (!order) throw notFound("Order");
    if (order.lines.length >= MAX_LINES_PER_ORDER)
      throw new ApiError(409, "limit_reached", `At most ${MAX_LINES_PER_ORDER} lines per order`);
    const account = await getRecord<Account>(ctx, "account", order.accountId);
    if (!account) throw notFound("Account");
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
    const line: OrderLine = {
      id: newId("ln"),
      productId: product.id,
      productName: product.name,
      sku: product.sku,
      qty: pricing.qty,
      termMonths: pricing.termMonths,
      selection: pricing.selection,
      customerType,
      pricing,
      asOf,
      addedAt: now(),
    };
    const updated: Order = {
      ...order,
      lines: [...order.lines, line],
      rev: order.rev + 1,
      updatedAt: now(),
    };
    await putRecord(ctx, "order", updated, false);
    return json(updated, 201);
  },
});

/** Change the deal terms on one line (discount, uplift, ramp). Reprices server-side; only while the order is a draft. */
export const adjustOrderLine = defineEndpoint({
  name: "orders.adjustLine",
  method: "PATCH",
  path: "/api/v1/orders/:id/lines/:lineId",
  input: adjustSchema,
  async run(ctx, input) {
    const order = await getRecord<Order>(ctx, "order", ctx.params.id!);
    if (!order) throw notFound("Order");
    const hasContract = (await listRecords<Contract>(ctx, "contract")).some(
      (c) => c.orderId === order.id,
    );
    if (order.status !== "draft" || order.contractId || hasContract)
      throw new ApiError(409, "order_locked", "Pricing is locked once the order has a contract");
    const line = order.lines.find((l) => l.id === ctx.params.lineId);
    if (!line) throw notFound("Line");
    const adjust = Object.keys(input).length ? input : undefined;
    const pricing = priceProductById(line.productId, order.currency, {
      qty: line.qty,
      termMonths: line.termMonths,
      selection: line.selection,
      customerType: line.customerType,
      asOf: line.asOf,
      adjust,
    });
    if (!pricing || !pricing.ok)
      throw new ApiError(
        422,
        "invalid_adjustment",
        "These terms do not apply to this line",
        pricing && !pricing.ok ? { errors: pricing.errors } : undefined,
      );
    const updated: Order = {
      ...order,
      lines: order.lines.map((l) => (l.id === line.id ? { ...l, pricing, adjust } : l)),
      rev: order.rev + 1,
      updatedAt: now(),
    };
    await putRecord(ctx, "order", updated, false);
    return json(updated);
  },
});

export const removeOrderLine = defineEndpoint({
  name: "orders.removeLine",
  method: "DELETE",
  path: "/api/v1/orders/:id/lines/:lineId",
  async run(ctx) {
    const order = await getRecord<Order>(ctx, "order", ctx.params.id!);
    if (!order) throw notFound("Order");
    if (!order.lines.some((l) => l.id === ctx.params.lineId)) throw notFound("Line");
    const updated: Order = {
      ...order,
      lines: order.lines.filter((l) => l.id !== ctx.params.lineId),
      rev: order.rev + 1,
      updatedAt: now(),
    };
    await putRecord(ctx, "order", updated, false);
    return json(updated);
  },
});
