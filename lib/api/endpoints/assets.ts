import "server-only";
import { z } from "zod";
import type { Asset } from "@/lib/assets/types";
import { notFound } from "@/lib/api/errors";
import { defineEndpoint, json } from "@/lib/api/endpoint";
import { asset, assetPage } from "@/lib/api/responses/records";
import { getRecord, listRecords } from "@/lib/data/records";
import { idPattern } from "@/lib/ids";
import { paginate, pageParams } from "@/lib/data/page";

export const listAssets = defineEndpoint({
  name: "assets.list",
  method: "GET",
  path: "/api/v1/assets",
  output: assetPage,
  input: z.strictObject({
    contractId: z.string().regex(idPattern("ctr")).optional(),
    orderId: z.string().regex(idPattern("ord")).optional(),
    ...pageParams,
  }),
  async run(ctx, input) {
    let data = await listRecords<Asset>(ctx, "asset");
    if (input.contractId) data = data.filter((a) => a.contractId === input.contractId);
    if (input.orderId) data = data.filter((a) => a.orderId === input.orderId);
    return json(paginate(data, input));
  },
});

export const getAsset = defineEndpoint({
  name: "assets.get",
  method: "GET",
  path: "/api/v1/assets/:id",
  output: asset,
  async run(ctx) {
    const a = await getRecord<Asset>(ctx, "asset", ctx.params.id!);
    if (!a) throw notFound("Asset");
    return json(a);
  },
});
