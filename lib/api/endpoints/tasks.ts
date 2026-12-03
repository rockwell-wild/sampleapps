import "server-only";
import { z } from "zod";
import { ApiError, notFound } from "@/lib/api/errors";
import { defineEndpoint, json, type HandlerCtx } from "@/lib/api/endpoint";
import type { Amendment } from "@/lib/amendments/types";
import type { Asset } from "@/lib/assets/types";
import type { Contract } from "@/lib/contracts/types";
import {
  deleteRecord,
  getRecord,
  listRecords,
  newId,
  putRecord,
  todayIso,
  type Kind,
} from "@/lib/data/records";
import type { Order } from "@/lib/orders/types";
import { deriveTasks } from "@/lib/tasks/derive";
import {
  LINK_KINDS,
  MAX_TASKS,
  type LinkKind,
  type ManualTask,
  type TaskItem,
  type TaskLink,
} from "@/lib/tasks/types";

const now = () => new Date().toISOString();

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (v) =>
      !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) &&
      new Date(`${v}T00:00:00Z`).toISOString().startsWith(v),
    "Not a real date",
  );

const linkSchema = z.strictObject({
  kind: z.enum(LINK_KINDS),
  id: z.string().regex(/^[a-z]{3}_[a-z0-9]{8}$/),
});

const HREF: Record<LinkKind, (id: string) => string> = {
  account: (id) => `/quote-to-cash/accounts/${id}`,
  order: (id) => `/quote-to-cash/orders/${id}`,
  contract: (id) => `/quote-to-cash/contracts/${id}`,
  asset: (id) => `/quote-to-cash/assets/${id}`,
  amendment: (id) => `/quote-to-cash/amendments/${id}`,
};

/** Label and URL of a linked record, or null when it is gone (deleted or never there). */
async function linkView(ctx: HandlerCtx, link: TaskLink | null): Promise<TaskItem["link"]> {
  if (!link) return null;
  const rec = await getRecord<{ number?: string; name?: string }>(ctx, link.kind as Kind, link.id);
  if (!rec) return null;
  return { ...link, label: rec.number ?? rec.name ?? link.id, href: HREF[link.kind](link.id) };
}

async function view(ctx: HandlerCtx, t: ManualTask): Promise<TaskItem> {
  return {
    id: t.id,
    source: "manual",
    title: t.title,
    note: t.note,
    dueDate: t.dueDate,
    status: t.status,
    link: await linkView(ctx, t.link),
  };
}

export const listTasks = defineEndpoint({
  name: "tasks.list",
  method: "GET",
  path: "/api/v1/tasks",
  async run(ctx) {
    const [manual, orders, contracts, assets, amendments] = await Promise.all([
      listRecords<ManualTask>(ctx, "task"),
      listRecords<Order>(ctx, "order"),
      listRecords<Contract>(ctx, "contract"),
      listRecords<Asset>(ctx, "asset"),
      listRecords<Amendment>(ctx, "amendment"),
    ]);
    const auto = deriveTasks({ orders, contracts, assets, amendments, today: todayIso() });
    return json({
      data: [...auto, ...(await Promise.all(manual.map((t) => view(ctx, t))))],
      today: todayIso(),
    });
  },
});

export const taskFields = {
  title: z.string().trim().min(1).max(120),
  note: z.string().trim().max(500),
  dueDate: isoDate.nullable(),
  link: linkSchema.nullable(),
};

export const createTask = defineEndpoint({
  name: "tasks.create",
  method: "POST",
  path: "/api/v1/tasks",
  input: z.strictObject({
    title: taskFields.title,
    note: taskFields.note.optional(),
    dueDate: taskFields.dueDate.optional(),
    link: taskFields.link.optional(),
  }),
  async run(ctx, input) {
    const existing = await listRecords<ManualTask>(ctx, "task");
    if (existing.length >= MAX_TASKS)
      throw new ApiError(409, "limit_reached", `At most ${MAX_TASKS} tasks per demo session`);
    if (input.link && !(await linkView(ctx, input.link)))
      throw new ApiError(422, "invalid_link", "The linked record does not exist");
    const t = now();
    const task: ManualTask = {
      id: newId("tsk"),
      title: input.title,
      note: input.note ?? "",
      dueDate: input.dueDate ?? null,
      status: "open",
      link: input.link ?? null,
      createdAt: t,
      updatedAt: t,
      completedAt: null,
    };
    await putRecord(ctx, "task", task, true);
    return json(await view(ctx, task), 201);
  },
});

export const patchTask = defineEndpoint({
  name: "tasks.patch",
  method: "PATCH",
  path: "/api/v1/tasks/:id",
  input: z
    .strictObject({
      title: taskFields.title.optional(),
      note: taskFields.note.optional(),
      dueDate: taskFields.dueDate.optional(),
      status: z.enum(["open", "done"]).optional(),
    })
    .refine((v) => Object.keys(v).length > 0, "Provide at least one field to change"),
  async run(ctx, input) {
    const task = await getRecord<ManualTask>(ctx, "task", ctx.params.id!);
    if (!task) throw notFound("Task");
    const t = now();
    const next: ManualTask = {
      ...task,
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.note !== undefined ? { note: input.note } : {}),
      ...(input.dueDate !== undefined ? { dueDate: input.dueDate } : {}),
      ...(input.status !== undefined
        ? { status: input.status, completedAt: input.status === "done" ? t : null }
        : {}),
      updatedAt: t,
    };
    await putRecord(ctx, "task", next, false);
    return json(await view(ctx, next));
  },
});

export const deleteTask = defineEndpoint({
  name: "tasks.delete",
  method: "DELETE",
  path: "/api/v1/tasks/:id",
  async run(ctx) {
    if (!(await getRecord<ManualTask>(ctx, "task", ctx.params.id!))) throw notFound("Task");
    await deleteRecord(ctx, "task", ctx.params.id!);
    return json({ ok: true });
  },
});
