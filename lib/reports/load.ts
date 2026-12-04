import "server-only";
import type { HandlerCtx } from "@/lib/api/endpoint";
import type { Account } from "@/lib/accounts/schema";
import type { Amendment } from "@/lib/amendments/types";
import type { Asset } from "@/lib/assets/types";
import type { Contract } from "@/lib/contracts/types";
import { listRecords } from "@/lib/data/records";
import type { ObjectDef, ObjectRecord } from "@/lib/objects/types";
import type { Obligation } from "@/lib/obligations/types";
import type { Order } from "@/lib/orders/types";
import type { ReportData } from "./catalog";

/** Reads everything a report can look at, once. Soft-deleted records are already left out. */
export async function loadReportData(ctx: HandlerCtx): Promise<ReportData> {
  const [accounts, orders, contracts, amendments, assets, obligations, defs, recs] =
    await Promise.all([
      listRecords<Account>(ctx, "account"),
      listRecords<Order>(ctx, "order"),
      listRecords<Contract>(ctx, "contract"),
      listRecords<Amendment>(ctx, "amendment"),
      listRecords<Asset>(ctx, "asset"),
      listRecords<Obligation>(ctx, "obligation"),
      listRecords<ObjectDef>(ctx, "objdef"),
      listRecords<ObjectRecord>(ctx, "objrec"),
    ]);
  return {
    accounts,
    orders,
    contracts,
    amendments,
    assets,
    obligations,
    objects: defs.map((def) => ({ def, records: recs.filter((r) => r.objectId === def.id) })),
  };
}
