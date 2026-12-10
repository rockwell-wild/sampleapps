import "server-only";
import { z } from "zod";
import { defineEndpoint, json, type HandlerCtx } from "@/lib/api/endpoint";
import { navigation } from "@/lib/api/responses/setup";
import { deleteRecord, getRecord, listRecords, putRecord } from "@/lib/data/records";
import {
  EMPTY_NAV,
  MAX_NAV_LABEL,
  resolveNav,
  type CustomNavSource,
  type NavConfig,
} from "@/lib/nav/items";
import type { ObjectDef } from "@/lib/objects/types";

const ID = "nav";
type Stored = NavConfig & { id: string; createdAt: string };

async function current(ctx: HandlerCtx) {
  const [stored, defs] = await Promise.all([
    getRecord<Stored>(ctx, "navcfg", ID),
    listRecords<ObjectDef>(ctx, "objdef"),
  ]);
  const config: NavConfig = stored
    ? { order: stored.order, hidden: stored.hidden, labels: stored.labels }
    : EMPTY_NAV;
  const sources: CustomNavSource[] = defs.map((d) => ({
    id: d.id,
    api: d.api,
    label: d.label,
    plural: d.plural,
  }));
  return { config, items: resolveNav(config, sources), customized: Boolean(stored) };
}

/** GET /api/v1/admin/navigation: the navigation as the visitor's admin has arranged it. */
export const getNavigation = defineEndpoint({
  name: "admin.navigation.get",
  method: "GET",
  path: "/api/v1/admin/navigation",
  output: navigation,
  async run(ctx) {
    return json(await current(ctx));
  },
});

const key = z.string().regex(/^(?:[a-z]{2,20}|obj:obj_[a-z0-9]{8})$/);

export const putNavigation = defineEndpoint({
  name: "admin.navigation.put",
  method: "PUT",
  path: "/api/v1/admin/navigation",
  output: navigation,
  input: z.strictObject({
    order: z.array(key).max(40),
    hidden: z.array(key).max(40),
    labels: z.record(key, z.string().trim().min(1).max(MAX_NAV_LABEL)),
  }),
  async run(ctx, input) {
    const known = new Set((await current(ctx)).items.map((i) => i.key));
    const keep = (k: string) => known.has(k);
    const config: NavConfig = {
      order: [...new Set(input.order.filter(keep))],
      // Settings stays visible so there is always a way back to the admin pages from the sidebar.
      hidden: [...new Set(input.hidden.filter(keep))].filter((k) => k !== "settings"),
      labels: Object.fromEntries(Object.entries(input.labels).filter(([k]) => keep(k))),
    };
    await putRecord(
      ctx,
      "navcfg",
      { id: ID, createdAt: new Date().toISOString(), ...config },
      false,
    );
    return json(await current(ctx));
  },
});

export const resetNavigation = defineEndpoint({
  name: "admin.navigation.reset",
  method: "DELETE",
  path: "/api/v1/admin/navigation",
  output: navigation,
  async run(ctx) {
    await deleteRecord(ctx, "navcfg", ID);
    return json(await current(ctx));
  },
});
