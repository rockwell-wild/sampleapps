import "server-only";
import { tool } from "ai";
import { z } from "zod";
import type { Account } from "@/lib/accounts/schema";
import { computeDelta } from "@/lib/amendments/engine";
import { ledgerForOrder } from "@/lib/amendments/service";
import { opSchema } from "@/lib/api/endpoints/amendments";
import type { Contract } from "@/lib/contracts/types";
import { todayIso } from "@/lib/data/records";
import { formatMoney } from "@/lib/money";
import { needAs, readAs } from "../read";
import { type Kit, asId } from "./kit";

/** Amendments to signed contracts (confirmed by the visitor). */
export function amendmentsTools(k: Kit) {
  const { rc, err, guarded, hc, refusedFor, pendingOutput } = k;
  return {
    amend_contract: tool({
      description:
        "Request an amendment of an ACTIVE contract's terms (redline against the signed text). Never executes by itself: the user must confirm.",
      inputSchema: z.strictObject({ contractId: asId.contract }),
      execute: guarded(async (i: { contractId: string }) => {
        const c = await readAs<Contract>(rc, "contract", i.contractId);
        if (!c) return err(404, "not_found", "Contract not found");
        const refused = await refusedFor(["amendments.create"], c.id);
        if (refused) return refused;
        if (c.kind !== "master" || c.status !== "active")
          return err(409, "not_amendable", "Only an active, signed contract can be amended.");
        return pendingOutput({
          kind: "amend_terms",
          summary: `Start a terms amendment of ${c.number}`,
          facts: [
            `Contract ${c.number}`,
            "Creates an editable copy of the signed text; your edits show as redlines against it.",
          ],
          args: { contractId: c.id },
        });
      }),
    }),

    amend_lines: tool({
      description:
        "Request line-item changes to an ACTIVE contract (add, remove, change quantity, upgrade, with co-term). The server prices them with day-based proration. Never executes by itself: the user must confirm.",
      inputSchema: z.strictObject({
        contractId: asId.contract,
        effectiveDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        ops: z.array(opSchema).min(1).max(12),
      }),
      execute: guarded(
        async (i: {
          contractId: string;
          effectiveDate?: string;
          ops: z.infer<typeof opSchema>[];
        }) => {
          const c = await readAs<Contract>(rc, "contract", i.contractId);
          if (!c) return err(404, "not_found", "Contract not found");
          const refused = await refusedFor(
            ["amendments.create", "amendments.patch", "amendments.createContract"],
            c.id,
          );
          if (refused) return refused;
          if (c.kind !== "master" || c.status !== "active")
            return err(409, "not_amendable", "Only an active, signed contract can be amended.");
          const account = await readAs<Account>(rc, "account", c.accountId);
          if (!account) return err(404, "not_found", "Account not found");
          const effectiveDate = i.effectiveDate ?? todayIso();
          await needAs(rc, "assets.list", c.orderId);
          const assets = await ledgerForOrder(hc(), c.orderId);
          const r = computeDelta({
            assets,
            ops: i.ops as never,
            effectiveDate,
            currency: account.currency,
            customerType: account.customerType,
          });
          if (!r.ok)
            return err(422, "invalid_amendment", "These changes are not valid.", {
              errors: r.errors,
            });
          const d = r.delta;
          return pendingOutput({
            kind: "amend_lines",
            summary: `Amend line items of ${c.number}`,
            facts: [
              `${d.added.length} added, ${d.removed.length} removed, ${d.changed.length} changed`,
              `Effective ${effectiveDate}`,
              `Net ${d.totalMinor < 0 ? "credit" : "additional fees"} ${formatMoney(Math.abs(d.totalMinor), d.currency)}`,
              ...[...d.added, ...d.removed, ...d.changed]
                .slice(0, 4)
                .map((l) => `${l.productName}: ${l.description}`),
            ],
            args: { contractId: c.id, effectiveDate, ops: i.ops },
          });
        },
      ),
    }),
  };
}
