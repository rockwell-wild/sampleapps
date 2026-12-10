import "server-only";
import { tool } from "ai";
import { z } from "zod";
import {
  createObligationEndpoint,
  listObligations,
  patchObligation,
} from "@/lib/api/endpoints/obligations";
import {
  LINK_KINDS,
  OBLIGATION_STATUSES,
  OBLIGATION_TYPES,
  OWNERS,
  type LinkKind,
  type ObligationItem,
  type ObligationStatus,
  type ObligationType,
  type Owner,
} from "@/lib/obligations/types";
import { safeText } from "../summarize";
import { idPattern } from "@/lib/ids";
import { type Kit } from "./kit";

/** Obligations: list, create and update. */
export function obligationsTools(k: Kit) {
  const { guarded, call, callAll } = k;
  return {
    list_obligations: tool({
      description:
        "List obligations (post-signature commitments and ad hoc ones), optionally only those linked to one record. Shows status, owner, due date and whether each is overdue. Read-only.",
      inputSchema: z.strictObject({
        kind: z.enum(LINK_KINDS).optional(),
        id: z
          .string()
          .regex(/^[a-z]{3}_[a-z0-9]{8}$/)
          .optional(),
      }),
      execute: guarded(async (i: { kind?: LinkKind; id?: string }) =>
        callAll<{ data: ObligationItem[]; today: string }>(
          listObligations,
          i.kind && i.id ? { kind: i.kind, id: i.id } : undefined,
          (b) => ({
            data: {
              today: b.today,
              obligations: b.data.slice(0, 30).map((o) => ({
                id: o.id,
                number: o.number,
                title: safeText(o.title, 160),
                type: o.type,
                status: o.status,
                overdue: o.overdue,
                owner: o.owner,
                dueDate: o.dueDate,
                linkedTo: o.link?.label ?? null,
              })),
            },
          }),
        ),
      ),
    }),

    create_obligation: tool({
      description:
        "Track a new obligation, optionally linked to an account, order, contract, asset or amendment id. Flows may then assign or escalate it automatically.",
      inputSchema: z.strictObject({
        title: z.string().trim().min(1).max(140),
        type: z.enum(OBLIGATION_TYPES).optional(),
        owner: z.enum(OWNERS).optional(),
        dueDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        kind: z.enum(LINK_KINDS).optional(),
        id: z
          .string()
          .regex(/^[a-z]{3}_[a-z0-9]{8}$/)
          .optional(),
      }),
      execute: guarded(
        async (i: {
          title: string;
          type?: ObligationType;
          owner?: Owner;
          dueDate?: string;
          kind?: LinkKind;
          id?: string;
        }) =>
          call<ObligationItem>(
            createObligationEndpoint,
            {
              title: i.title,
              type: i.type,
              owner: i.owner,
              dueDate: i.dueDate ?? null,
              link: i.kind && i.id ? { kind: i.kind, id: i.id } : null,
            },
            {},
            (o) => ({
              data: {
                id: o.id,
                number: o.number,
                title: safeText(o.title, 160),
                owner: o.owner,
                dueDate: o.dueDate,
              },
            }),
          ),
      ),
    }),

    update_obligation: tool({
      description:
        "Change an obligation's status (open, in_progress, blocked, done, waived), owner or due date. Flows may react to a status change.",
      inputSchema: z.strictObject({
        obligationId: z.string().regex(idPattern("obl")),
        status: z.enum(OBLIGATION_STATUSES).optional(),
        owner: z.enum(OWNERS).optional(),
        dueDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
      }),
      execute: guarded(
        async (i: {
          obligationId: string;
          status?: ObligationStatus;
          owner?: Owner;
          dueDate?: string;
        }) =>
          call<ObligationItem>(
            patchObligation,
            { status: i.status, owner: i.owner, dueDate: i.dueDate },
            { id: i.obligationId },
            (o) => ({ data: { number: o.number, status: o.status, owner: o.owner } }),
          ),
      ),
    }),
  };
}
