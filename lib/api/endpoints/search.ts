import "server-only";
import { z } from "zod";
import type { Account } from "@/lib/accounts/schema";
import { loadAccess } from "@/lib/access/enforce";
import { defineEndpoint, json } from "@/lib/api/endpoint";
import { searchResults } from "@/lib/api/responses/records";
import type { Amendment } from "@/lib/amendments/types";
import type { Asset } from "@/lib/assets/types";
import { PRODUCTS } from "@/lib/catalog";
import type { Contract } from "@/lib/contracts/types";
import { listRecords } from "@/lib/data/records";
import type { Order } from "@/lib/orders/types";
import { search } from "@/lib/search";
import type { Obligation } from "@/lib/obligations/types";
import type { ManualTask } from "@/lib/tasks/types";

/** GET /api/v1/search?q=: one call across every record type and the catalog. Empty q returns recent records. */
export const searchEndpoint = defineEndpoint({
  name: "search.query",
  method: "GET",
  path: "/api/v1/search",
  output: searchResults,
  input: z.strictObject({ q: z.string().trim().max(80).optional() }),
  async run(ctx, input) {
    const allowed = (await loadAccess(ctx)).permissions;
    // Only the record types this profile may read are loaded, so nothing else can match.
    const only = <T extends { createdAt: string }>(
      kind: "account" | "order" | "contract" | "asset" | "amendment" | "task" | "obligation",
    ) => (allowed.has(`${kind}:read`) ? listRecords<T>(ctx, kind) : Promise.resolve([] as T[]));
    const [accounts, orders, contracts, assets, amendments, tasks, obligations] = await Promise.all(
      [
        only<Account>("account"),
        only<Order>("order"),
        only<Contract>("contract"),
        only<Asset>("asset"),
        only<Amendment>("amendment"),
        only<ManualTask>("task"),
        only<Obligation>("obligation"),
      ],
    );
    const data = search(
      { accounts, orders, contracts, assets, amendments, tasks, obligations, products: PRODUCTS },
      input.q ?? "",
    );
    return json({ data });
  },
});
