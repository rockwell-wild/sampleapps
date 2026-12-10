import "server-only";
import { defineEndpoint, json } from "@/lib/api/endpoint";
import { ok } from "@/lib/api/responses/kit";
import { binEmptied, binItems } from "@/lib/api/responses/records";
import {
  deleteAccount,
  deleteContract,
  deleteOrder,
  emptyBin,
  listBin,
  purgeItem,
  restoreItem,
} from "@/lib/data/bin";

export const binList = defineEndpoint({
  name: "bin.list",
  method: "GET",
  path: "/api/v1/bin",
  output: binItems,
  async run(ctx) {
    return json({ data: await listBin(ctx) });
  },
});

export const binRestore = defineEndpoint({
  name: "bin.restore",
  method: "POST",
  path: "/api/v1/bin/:kind/:id/restore",
  output: ok,
  async run(ctx) {
    await restoreItem(ctx, ctx.params.kind!, ctx.params.id!);
    return json({ ok: true });
  },
});

export const binPurge = defineEndpoint({
  name: "bin.purge",
  method: "DELETE",
  path: "/api/v1/bin/:kind/:id",
  output: ok,
  async run(ctx) {
    await purgeItem(ctx, ctx.params.kind!, ctx.params.id!);
    return json({ ok: true });
  },
});

export const binEmpty = defineEndpoint({
  name: "bin.empty",
  method: "DELETE",
  path: "/api/v1/bin",
  output: binEmptied,
  async run(ctx) {
    return json({ removed: await emptyBin(ctx) });
  },
});

export const deleteOrderEndpoint = defineEndpoint({
  name: "orders.delete",
  method: "DELETE",
  path: "/api/v1/orders/:id",
  output: ok,
  async run(ctx) {
    await deleteOrder(ctx, ctx.params.id!);
    return json({ ok: true });
  },
});

export const deleteContractEndpoint = defineEndpoint({
  name: "contracts.delete",
  method: "DELETE",
  path: "/api/v1/contracts/:id",
  output: ok,
  async run(ctx) {
    await deleteContract(ctx, ctx.params.id!);
    return json({ ok: true });
  },
});

export const deleteAccountEndpoint = defineEndpoint({
  name: "accounts.delete",
  method: "DELETE",
  path: "/api/v1/accounts/:id",
  output: ok,
  async run(ctx) {
    await deleteAccount(ctx, ctx.params.id!);
    return json({ ok: true });
  },
});
