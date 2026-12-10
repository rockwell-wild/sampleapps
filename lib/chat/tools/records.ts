import "server-only";
import { transferOwner } from "@/lib/api/endpoints/transfer";
import { userName } from "@/lib/access/model";
import { tool } from "ai";
import { z } from "zod";
import type { Account } from "@/lib/accounts/schema";
import type { Amendment } from "@/lib/amendments/types";
import { listAccounts } from "@/lib/api/endpoints/accounts";
import { listAmendments } from "@/lib/api/endpoints/amendments";
import { listAssets } from "@/lib/api/endpoints/assets";
import { listContracts } from "@/lib/api/endpoints/contracts";
import { listOrders } from "@/lib/api/endpoints/orders";
import { listRelated } from "@/lib/api/endpoints/related";
import type { Asset } from "@/lib/assets/types";
import type { Contract } from "@/lib/contracts/types";
import type { OrderSummary } from "@/lib/orders/summary";
import { accountView, amendmentView, assetView, contractView } from "../summarize";
import { type Kit, type Body } from "./kit";

/** Reading across records, related lists, and changing an owner. */
export function recordsTools(k: Kit) {
  const { guarded, call, callAll } = k;
  return {
    list_records: tool({
      description: "List records of one kind in this demo session.",
      inputSchema: z.strictObject({
        kind: z.enum(["account", "order", "contract", "asset", "amendment"]),
      }),
      execute: guarded(async (i: { kind: string }) => {
        switch (i.kind) {
          case "account":
            return callAll<{ data: Account[] }>(listAccounts, undefined, (b) => ({
              data: b.data.slice(-20).map(accountView),
            }));
          case "order":
            return callAll<{ data: OrderSummary[] }>(listOrders, undefined, (b) => ({
              data: b.data.slice(-20).map((o) => ({
                id: o.id,
                number: o.number,
                owner: userName(o.ownerId),
                status: o.status,
                lines: o.lineCount,
              })),
            }));
          case "contract":
            return callAll<{ data: Contract[] }>(listContracts, undefined, (b) => ({
              data: b.data.slice(-20).map(contractView),
            }));
          case "asset":
            return callAll<{ data: Asset[] }>(listAssets, undefined, (b) => ({
              data: b.data.slice(-30).map(assetView),
            }));
          default:
            return callAll<{ data: Amendment[] }>(listAmendments, undefined, (b) => ({
              data: b.data.slice(-20).map(amendmentView),
            }));
        }
      }),
    }),

    list_related: tool({
      description: "List records related to an account, order, contract, asset or amendment.",
      inputSchema: z.strictObject({
        type: z.enum(["account", "order", "contract", "asset", "amendment"]),
        id: z.string().regex(/^[a-z]{3}_[a-z0-9]{8}$/),
      }),
      execute: guarded(async (i: { type: string; id: string }) =>
        call<{ data: Body[] }>(listRelated, i, {}, (b) => ({ data: b.data.slice(0, 30) })),
      ),
    }),

    change_owner: tool({
      description:
        "Give an account, order or contract to another person. Needs the manager or administrator profile. For an account, cascade also moves its orders and contracts. People: u_mgr Morgan Lee (manager), u_rep1 Avery Chen and u_rep2 Riley Okafor (sales reps), u_admin Jordan Reyes (administrator), u_sup Sam Novak (support).",
      inputSchema: z.strictObject({
        kind: z.enum(["account", "order", "contract"]),
        id: z.string().regex(/^[a-z]{3}_[a-z0-9]{8}$/),
        owner: z.enum(["u_admin", "u_mgr", "u_rep1", "u_rep2", "u_sup"]),
        cascade: z.boolean().optional(),
      }),
      execute: guarded(async (i: { kind: string; id: string; owner: string; cascade?: boolean }) =>
        call<{ ownerName: string; moved: unknown[] }>(transferOwner, i, {}, (b) => ({
          data: { owner: b.ownerName, moved: b.moved.length },
        })),
      ),
    }),
  };
}
