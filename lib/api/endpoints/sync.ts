import "server-only";
import { z } from "zod";
import type { Account } from "@/lib/accounts/schema";
import { notFound } from "@/lib/api/errors";
import { defineEndpoint, json } from "@/lib/api/endpoint";
import { syncPreview, syncSent } from "@/lib/api/responses/setup";
import type { Contract } from "@/lib/contracts/types";
import { getRecord, listRecords, todayIso } from "@/lib/data/records";
import {
  AUTH_EXAMPLE,
  crmOpportunity,
  erpSalesOrder,
  type SyncInput,
} from "@/lib/integrations/mapping";
import { deliverWebhook } from "@/lib/obligations/webhooks";
import type { Order } from "@/lib/orders/types";

async function load(ctx: Parameters<Parameters<typeof defineEndpoint>[0]["run"]>[0], id: string) {
  const order = await getRecord<Order>(ctx, "order", id);
  if (!order) throw notFound("Order");
  const account = await getRecord<Account>(ctx, "account", order.accountId);
  if (!account) throw notFound("Account");
  const contract = (await listRecords<Contract>(ctx, "contract")).find(
    (c) => c.orderId === order.id && c.kind === "master",
  );
  const input: SyncInput = {
    order,
    account,
    contractStatus: contract?.status ?? null,
    today: todayIso(),
  };
  return {
    crm: crmOpportunity(input),
    erp: erpSalesOrder(input),
  };
}

/** GET /api/v1/orders/:id/sync: the payloads a CRM and an ERP would receive for this order, and how a real integration authenticates. */
export const previewOrderSync = defineEndpoint({
  name: "orders.syncPreview",
  method: "GET",
  path: "/api/v1/orders/:id/sync",
  output: syncPreview,
  async run(ctx) {
    return json({ ...(await load(ctx, ctx.params.id!)), auth: AUTH_EXAMPLE });
  },
});

/** POST /api/v1/orders/:id/sync: sends both payloads, signed, to this session's webhook inbox. Nothing leaves the app. */
export const sendOrderSync = defineEndpoint({
  name: "orders.sync",
  method: "POST",
  path: "/api/v1/orders/:id/sync",
  output: syncSent,
  input: z.strictObject({
    targets: z
      .array(z.enum(["crm", "erp"]))
      .min(1)
      .optional(),
  }),
  async run(ctx, input) {
    const p = await load(ctx, ctx.params.id!);
    const targets = input.targets ?? (["crm", "erp"] as const);
    const flow = { id: "integration", name: "CRM and ERP sync" };
    const sent: string[] = [];
    for (const t of targets) {
      const event = t === "crm" ? "crm.opportunity.upsert" : "erp.sales_order.create";
      await deliverWebhook(ctx, { url: null, flow, event, data: p[t] as Record<string, unknown> });
      sent.push(event);
    }
    return json({ sent, target: "Demo inbox" });
  },
});
