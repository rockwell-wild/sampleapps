import "server-only";
import { defineEndpoint, json } from "@/lib/api/endpoint";
import { webhookDeliveries } from "@/lib/api/responses/setup";
import { allowedHosts, listDeliveries } from "@/lib/obligations/webhooks";

/** GET /api/v1/webhooks: what flows have sent from this session (newest first), and which external hosts are allowed. */
export const listWebhooks = defineEndpoint({
  name: "webhooks.list",
  method: "GET",
  path: "/api/v1/webhooks",
  output: webhookDeliveries,
  async run(ctx) {
    return json({ data: await listDeliveries(ctx), allowedHosts: allowedHosts() });
  },
});
