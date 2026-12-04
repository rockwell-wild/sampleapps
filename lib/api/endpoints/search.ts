import "server-only";
import { z } from "zod";
import type { Account } from "@/lib/accounts/schema";
import { defineEndpoint, json } from "@/lib/api/endpoint";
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
  input: z.strictObject({ q: z.string().trim().max(80).optional() }),
  async run(ctx, input) {
    const [accounts, orders, contracts, assets, amendments, tasks, obligations] = await Promise.all(
      [
        listRecords<Account>(ctx, "account"),
        listRecords<Order>(ctx, "order"),
        listRecords<Contract>(ctx, "contract"),
        listRecords<Asset>(ctx, "asset"),
        listRecords<Amendment>(ctx, "amendment"),
        listRecords<ManualTask>(ctx, "task"),
        listRecords<Obligation>(ctx, "obligation"),
      ],
    );
    const data = search(
      { accounts, orders, contracts, assets, amendments, tasks, obligations, products: PRODUCTS },
      input.q ?? "",
    );
    return json({ data });
  },
});
