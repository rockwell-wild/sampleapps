import "server-only";
import { z } from "zod";
import { ApiError, notFound } from "@/lib/api/errors";
import { defineEndpoint, json } from "@/lib/api/endpoint";
import { deleteRecord, getRecord, listRecords, newId, putRecord } from "@/lib/data/records";
import { checkWebhookUrl } from "@/lib/obligations/webhooks";
import { listRunLog, runTick, seedStarterFlows } from "@/lib/obligations/engine";
import {
  EVENTS,
  MAX_FLOWS,
  OPS,
  fieldsFor,
  needsObligation,
  isObligationEvent,
  type Flow,
} from "@/lib/obligations/flows";
import { OBLIGATION_STATUSES, OBLIGATION_TYPES, OWNERS, PRIORITIES } from "@/lib/obligations/types";

const offset = z.number().int().min(-1000).max(1000);

const actionSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("create_obligation"),
    title: z.string().trim().min(1).max(140),
    obType: z.enum(OBLIGATION_TYPES),
    owner: z.enum(OWNERS),
    priority: z.enum(PRIORITIES),
    dueOffsetDays: offset,
    dueFrom: z.enum(["today", "term_end"]),
  }),
  z.strictObject({ type: z.literal("set_owner"), owner: z.enum(OWNERS) }),
  z.strictObject({ type: z.literal("set_priority"), priority: z.enum(PRIORITIES) }),
  z.strictObject({ type: z.literal("set_status"), status: z.enum(OBLIGATION_STATUSES) }),
  z.strictObject({ type: z.literal("webhook"), url: z.string().trim().max(300).nullable() }),
  z.strictObject({
    type: z.literal("create_task"),
    title: z.string().trim().min(1).max(120),
    dueOffsetDays: offset,
  }),
]);

const conditionSchema = z.strictObject({
  field: z.string().max(60),
  op: z.enum(OPS),
  value: z.string().trim().max(80),
});

const body = {
  name: z.string().trim().min(1).max(80),
  enabled: z.boolean(),
  event: z.enum(EVENTS),
  toStatus: z.enum(OBLIGATION_STATUSES).nullable(),
  conditions: z.array(conditionSchema).max(5),
  actions: z.array(actionSchema).min(1).max(5),
};

/** Checks that the pieces make sense together: fields belong to the event, actions can act on it. */
function check(f: Pick<Flow, "event" | "toStatus" | "conditions" | "actions">) {
  const allowed = new Set(fieldsFor(f.event).map((x) => x.id));
  for (const c of f.conditions)
    if (!allowed.has(c.field))
      throw new ApiError(
        422,
        "invalid_condition",
        `"${c.field}" cannot be tested for this trigger`,
      );
  if (f.toStatus && f.event !== "obligation_status_changed")
    throw new ApiError(422, "invalid_trigger", "toStatus only applies to status changes");
  for (const a of f.actions)
    if (a.type === "webhook" && a.url) {
      try {
        checkWebhookUrl(a.url);
      } catch (e) {
        throw new ApiError(422, "invalid_webhook", e instanceof Error ? e.message : "Invalid URL");
      }
    }
  if (!isObligationEvent(f.event) && f.actions.some(needsObligation))
    throw new ApiError(
      422,
      "invalid_action",
      "A contract trigger has no obligation to reassign or change. Use create obligation or create task.",
    );
}

const now = () => new Date().toISOString();

export const listFlows = defineEndpoint({
  name: "flows.list",
  method: "GET",
  path: "/api/v1/flows",
  async run(ctx) {
    await runTick(ctx);
    return json({ data: await listRecords<Flow>(ctx, "flow"), log: await listRunLog(ctx) });
  },
});

export const createFlow = defineEndpoint({
  name: "flows.create",
  method: "POST",
  path: "/api/v1/flows",
  input: z.strictObject({
    ...body,
    enabled: body.enabled.optional(),
    toStatus: body.toStatus.optional(),
  }),
  async run(ctx, input) {
    if ((await listRecords<Flow>(ctx, "flow")).length >= MAX_FLOWS)
      throw new ApiError(409, "limit_reached", `At most ${MAX_FLOWS} flows per demo session`);
    const t = now();
    const flow: Flow = {
      id: newId("flw"),
      ...input,
      enabled: input.enabled ?? true,
      toStatus: input.toStatus ?? null,
      createdAt: t,
      updatedAt: t,
    };
    check(flow);
    await putRecord(ctx, "flow", flow, true);
    return json(flow, 201);
  },
});

export const patchFlow = defineEndpoint({
  name: "flows.patch",
  method: "PATCH",
  path: "/api/v1/flows/:id",
  input: z
    .strictObject({
      name: body.name.optional(),
      enabled: body.enabled.optional(),
      event: body.event.optional(),
      toStatus: body.toStatus.optional(),
      conditions: body.conditions.optional(),
      actions: body.actions.optional(),
    })
    .refine((v) => Object.keys(v).length > 0, "Provide at least one field to change"),
  async run(ctx, input) {
    const flow = await getRecord<Flow>(ctx, "flow", ctx.params.id!);
    if (!flow) throw notFound("Flow");
    const next: Flow = { ...flow, ...input, updatedAt: now() };
    if (input.event && input.event !== "obligation_status_changed" && input.toStatus === undefined)
      next.toStatus = null;
    check(next);
    await putRecord(ctx, "flow", next, false);
    return json(next);
  },
});

export const deleteFlow = defineEndpoint({
  name: "flows.delete",
  method: "DELETE",
  path: "/api/v1/flows/:id",
  async run(ctx) {
    if (!(await getRecord<Flow>(ctx, "flow", ctx.params.id!))) throw notFound("Flow");
    await deleteRecord(ctx, "flow", ctx.params.id!);
    return json({ ok: true });
  },
});

/** Adds back any starter flow that is missing. */
export const restoreStarterFlows = defineEndpoint({
  name: "flows.starter",
  method: "POST",
  path: "/api/v1/flows/starter",
  async run(ctx) {
    return json({ added: await seedStarterFlows(ctx, true) }, 201);
  },
});
