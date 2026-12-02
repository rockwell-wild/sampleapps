import "server-only";
import { z } from "zod";
import type { Asset } from "@/lib/assets/types";
import { notFound } from "@/lib/api/errors";
import { defineEndpoint, json } from "@/lib/api/endpoint";
import { getRecord, listRecords } from "@/lib/data/records";

export const listAssets = defineEndpoint({
  name: "assets.list",
  method: "GET",
  path: "/api/v1/assets",
  input: z.strictObject({
    contractId: z
      .string()
      .regex(/^ctr_[a-z0-9]{8}$/)
      .optional(),
    orderId: z
      .string()
      .regex(/^ord_[a-z0-9]{8}$/)
      .optional(),
  }),
  async run(ctx, input) {
    let data = await listRecords<Asset>(ctx, "asset");
    if (input.contractId) data = data.filter((a) => a.contractId === input.contractId);
    if (input.orderId) data = data.filter((a) => a.orderId === input.orderId);
    return json({ data });
  },
});

export const getAsset = defineEndpoint({
  name: "assets.get",
  method: "GET",
  path: "/api/v1/assets/:id",
  async run(ctx) {
    const a = await getRecord<Asset>(ctx, "asset", ctx.params.id!);
    if (!a) throw notFound("Asset");
    return json(a);
  },
});
