import "server-only";
import { z } from "zod";
import type { Contract } from "@/lib/contracts/types";
import { defineEndpoint, json } from "@/lib/api/endpoint";
import { transferred } from "@/lib/api/responses/setup";
import { notFound } from "@/lib/api/errors";
import { USERS, userById } from "@/lib/access/model";
import { getRecord, listRecords, putRecord } from "@/lib/data/records";
import type { Order } from "@/lib/orders/types";
import { ApiError } from "@/lib/api/errors";

type Owned = { id: string; ownerId?: string };

/**
 * POST /api/v1/owner: give an account, order or contract to someone else. Needs "edit all" (managers and
 * administrators), because it is how a record leaves the person who made it. Moving an account can also
 * move its orders and contracts, which is what a territory change looks like.
 */
export const transferOwner = defineEndpoint({
  name: "records.transfer",
  method: "POST",
  path: "/api/v1/owner",
  output: transferred,
  input: z.strictObject({
    kind: z.enum(["account", "order", "contract"]),
    id: z.string().regex(/^[a-z]{3}_[a-z0-9]{8}$/),
    owner: z.enum(USERS.map((u) => u.id) as [string, ...string[]]),
    /** For an account: also move its orders and contracts. */
    cascade: z.boolean().optional(),
  }),
  async run(ctx, input) {
    const person = userById(input.owner)!;
    // Read Only and Customer Support cannot own work they are not able to do.
    if (person.profile === "readonly")
      throw new ApiError(
        422,
        "validation_failed",
        `${person.name} has a read only profile and cannot own records`,
      );
    const rec = await getRecord<Owned>(ctx, input.kind, input.id);
    if (!rec) throw notFound("Record");
    const moved: { kind: string; id: string }[] = [];
    const move = async (kind: "account" | "order" | "contract", r: Owned) => {
      if (r.ownerId === input.owner) return;
      await putRecord(ctx, kind, { ...r, ownerId: input.owner }, false);
      moved.push({ kind, id: r.id });
    };
    await move(input.kind, rec);
    if (input.kind === "account" && input.cascade) {
      for (const o of await listRecords<Order>(ctx, "order"))
        if (o.accountId === input.id) await move("order", o);
      for (const c of await listRecords<Contract>(ctx, "contract"))
        if (c.accountId === input.id) await move("contract", c);
    }
    return json({ owner: input.owner, ownerName: person.name, moved });
  },
});
