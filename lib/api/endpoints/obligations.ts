import "server-only";
import { z } from "zod";
import { ApiError, notFound } from "@/lib/api/errors";
import { defineEndpoint, json } from "@/lib/api/endpoint";
import { obligation, obligationPage } from "@/lib/api/responses/work";
import { ok } from "@/lib/api/responses/kit";
import {
  deleteRecord,
  getRecord,
  listRecords,
  todayIso,
  expectRev,
  revField,
} from "@/lib/data/records";
import type { Note } from "@/lib/notes/types";
import { createWithFlows, runTick, updateWithFlows } from "@/lib/obligations/engine";
import { linkView, obligationView } from "@/lib/obligations/service";
import {
  LINK_KINDS,
  OBLIGATION_STATUSES,
  OBLIGATION_TYPES,
  OWNERS,
  PRIORITIES,
  type Obligation,
} from "@/lib/obligations/types";
import { paginate, pageParams } from "@/lib/data/page";

export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => new Date(`${v}T00:00:00Z`).toISOString().startsWith(v), "Not a real date");

const idPattern = /^[a-z]{3}_[a-z0-9]{8}$/;
const linkSchema = z.strictObject({ kind: z.enum(LINK_KINDS), id: z.string().regex(idPattern) });

const fields = {
  title: z.string().trim().min(1).max(140),
  description: z.string().trim().max(1000),
  type: z.enum(OBLIGATION_TYPES),
  status: z.enum(OBLIGATION_STATUSES),
  priority: z.enum(PRIORITIES),
  owner: z.enum(OWNERS),
  dueDate: isoDate.nullable(),
  completionNote: z.string().trim().max(500),
};

/** Lists obligations. Also evaluates the time driven flows (overdue, due soon), once per due date. */
export const listObligations = defineEndpoint({
  name: "obligations.list",
  method: "GET",
  path: "/api/v1/obligations",
  output: obligationPage,
  input: z.strictObject({
    kind: z.enum(LINK_KINDS).optional(),
    id: z.string().regex(idPattern).optional(),
    ...pageParams,
  }),
  async run(ctx, input) {
    const today = todayIso();
    await runTick(ctx);
    let all = await listRecords<Obligation>(ctx, "obligation");
    if (input.kind && input.id)
      all = all.filter((o) => o.link?.kind === input.kind && o.link?.id === input.id);
    const page = paginate(all, input);
    return json({
      ...page,
      data: await Promise.all(page.data.map((o) => obligationView(ctx, o, today))),
      today,
    });
  },
});

export const createObligationEndpoint = defineEndpoint({
  name: "obligations.create",
  method: "POST",
  path: "/api/v1/obligations",
  output: obligation,
  input: z.strictObject({
    title: fields.title,
    description: fields.description.optional(),
    type: fields.type.optional(),
    priority: fields.priority.optional(),
    owner: fields.owner.optional(),
    dueDate: fields.dueDate.optional(),
    link: linkSchema.nullable().optional(),
  }),
  async run(ctx, input) {
    if (input.link && !(await linkView(ctx, input.link)))
      throw new ApiError(422, "invalid_link", "The linked record does not exist");
    const { link, ...rest } = input;
    const ob = await createWithFlows(ctx, { ...rest, link: link ?? null });
    return json(await obligationView(ctx, ob), 201);
  },
});

export const patchObligation = defineEndpoint({
  name: "obligations.patch",
  method: "PATCH",
  path: "/api/v1/obligations/:id",
  output: obligation,
  input: z
    .strictObject({
      title: fields.title.optional(),
      description: fields.description.optional(),
      type: fields.type.optional(),
      status: fields.status.optional(),
      priority: fields.priority.optional(),
      owner: fields.owner.optional(),
      dueDate: fields.dueDate.optional(),
      completionNote: fields.completionNote.optional(),
      rev: revField,
    })
    .refine((v) => Object.keys(v).some((k) => k !== "rev"), "Provide at least one field to change"),
  async run(ctx, { rev, ...patch }) {
    const ob = await getRecord<Obligation>(ctx, "obligation", ctx.params.id!);
    if (!ob) throw notFound("Obligation");
    expectRev(ctx, "obligation", ob, rev);
    return json(await obligationView(ctx, await updateWithFlows(ctx, ob, patch)));
  },
});

export const deleteObligation = defineEndpoint({
  name: "obligations.delete",
  method: "DELETE",
  path: "/api/v1/obligations/:id",
  output: ok,
  async run(ctx) {
    if (!(await getRecord<Obligation>(ctx, "obligation", ctx.params.id!)))
      throw notFound("Obligation");
    await deleteRecord(ctx, "obligation", ctx.params.id!);
    for (const n of await listRecords<Note>(ctx, "note"))
      if (n.kind === "obligation" && n.recordId === ctx.params.id!)
        await deleteRecord(ctx, "note", n.id);
    return json({ ok: true });
  },
});
