import "server-only";
import { z } from "zod";
import { ApiError, notFound } from "@/lib/api/errors";
import { defineEndpoint, json, type HandlerCtx } from "@/lib/api/endpoint";
import {
  deleteRecord,
  getRecord,
  listRecords,
  newId,
  putRecord,
  todayIso,
  type Kind,
} from "@/lib/data/records";
import {
  LINK_KINDS,
  MAX_OBLIGATIONS,
  OBLIGATION_STATUSES,
  OBLIGATION_TYPES,
  OWNERS,
  PRIORITIES,
  dueInfo,
  isClosed,
  type LinkKind,
  type Obligation,
  type ObligationItem,
  type ObligationLink,
} from "@/lib/obligations/types";

const now = () => new Date().toISOString();

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => new Date(`${v}T00:00:00Z`).toISOString().startsWith(v), "Not a real date");

const idPattern = /^[a-z]{3}_[a-z0-9]{8}$/;
const linkSchema = z.strictObject({ kind: z.enum(LINK_KINDS), id: z.string().regex(idPattern) });

const HREF: Record<LinkKind, (id: string) => string> = {
  account: (id) => `/quote-to-cash/accounts/${id}`,
  order: (id) => `/quote-to-cash/orders/${id}`,
  contract: (id) => `/quote-to-cash/contracts/${id}`,
  asset: (id) => `/quote-to-cash/assets/${id}`,
  amendment: (id) => `/quote-to-cash/amendments/${id}`,
};

async function linkView(ctx: HandlerCtx, link: ObligationLink | null) {
  if (!link) return null;
  const rec = await getRecord<{ number?: string; name?: string }>(ctx, link.kind as Kind, link.id);
  if (!rec) return null;
  return { ...link, label: rec.number ?? rec.name ?? link.id, href: HREF[link.kind](link.id) };
}

export async function obligationView(
  ctx: HandlerCtx,
  o: Obligation,
  today = todayIso(),
): Promise<ObligationItem> {
  const { link, ...rest } = o;
  return { ...rest, ...dueInfo(o, today), link: await linkView(ctx, link) };
}

/** Creates an obligation. Shared by the endpoint, and by contract signing and flows in later changes. */
export async function createObligation(
  ctx: HandlerCtx,
  input: Partial<Obligation> & Pick<Obligation, "title">,
): Promise<Obligation> {
  const existing = await listRecords<Obligation>(ctx, "obligation");
  if (existing.length >= MAX_OBLIGATIONS)
    throw new ApiError(
      409,
      "limit_reached",
      `At most ${MAX_OBLIGATIONS} obligations per demo session`,
    );
  const next =
    existing.reduce((m, o) => Math.max(m, Number(o.number.replace(/\D/g, "")) || 0), 0) + 1;
  const t = now();
  const ob: Obligation = {
    id: newId("obl"),
    number: `OBL-${String(next).padStart(4, "0")}`,
    description: "",
    type: "other",
    status: "open",
    priority: "normal",
    owner: "Account manager",
    dueDate: null,
    link: null,
    source: "manual",
    completionNote: "",
    createdAt: t,
    updatedAt: t,
    completedAt: null,
    ...input,
  };
  await putRecord(ctx, "obligation", ob, true);
  return ob;
}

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

export const listObligations = defineEndpoint({
  name: "obligations.list",
  method: "GET",
  path: "/api/v1/obligations",
  input: z.strictObject({
    kind: z.enum(LINK_KINDS).optional(),
    id: z.string().regex(idPattern).optional(),
  }),
  async run(ctx, input) {
    const today = todayIso();
    let all = await listRecords<Obligation>(ctx, "obligation");
    if (input.kind && input.id)
      all = all.filter((o) => o.link?.kind === input.kind && o.link?.id === input.id);
    return json({ data: await Promise.all(all.map((o) => obligationView(ctx, o, today))), today });
  },
});

export const createObligationEndpoint = defineEndpoint({
  name: "obligations.create",
  method: "POST",
  path: "/api/v1/obligations",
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
    const ob = await createObligation(ctx, { ...rest, link: link ?? null });
    return json(await obligationView(ctx, ob), 201);
  },
});

export const patchObligation = defineEndpoint({
  name: "obligations.patch",
  method: "PATCH",
  path: "/api/v1/obligations/:id",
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
    })
    .refine((v) => Object.keys(v).length > 0, "Provide at least one field to change"),
  async run(ctx, input) {
    const ob = await getRecord<Obligation>(ctx, "obligation", ctx.params.id!);
    if (!ob) throw notFound("Obligation");
    const t = now();
    const status = input.status ?? ob.status;
    const next: Obligation = {
      ...ob,
      ...input,
      completedAt: isClosed(status) ? (isClosed(ob.status) ? ob.completedAt : t) : null,
      updatedAt: t,
    };
    await putRecord(ctx, "obligation", next, false);
    return json(await obligationView(ctx, next));
  },
});

export const deleteObligation = defineEndpoint({
  name: "obligations.delete",
  method: "DELETE",
  path: "/api/v1/obligations/:id",
  async run(ctx) {
    if (!(await getRecord<Obligation>(ctx, "obligation", ctx.params.id!)))
      throw notFound("Obligation");
    await deleteRecord(ctx, "obligation", ctx.params.id!);
    return json({ ok: true });
  },
});
