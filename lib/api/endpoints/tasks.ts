import "server-only";
import { z } from "zod";
import { ApiError, notFound } from "@/lib/api/errors";
import { defineEndpoint, json, type HandlerCtx } from "@/lib/api/endpoint";
import { task, taskList, taskReminder } from "@/lib/api/responses/work";
import { ok } from "@/lib/api/responses/kit";
import { loadAccess } from "@/lib/access/enforce";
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
  expectRev,
  revField,
  type Kind,
} from "@/lib/data/records";
import type { Order } from "@/lib/orders/types";
import { deriveTasks } from "@/lib/tasks/derive";
import { reminderEmail } from "@/lib/tasks/reminder";
import { ASSIGNEE_NAMES, findAssignee } from "@/lib/tasks/roster";
import {
  LINK_KINDS,
  MAX_REMINDERS_PER_TASK,
  MAX_TASKS,
  MAX_TASK_EVENTS,
  type LinkKind,
  type TaskEvent,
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

/** The customer account of a linked record (the record itself when it is an account). */
async function accountOf(ctx: HandlerCtx, link: TaskLink | null): Promise<string | null> {
  if (!link) return null;
  if (link.kind === "account") return link.id;
  const rec = await getRecord<{ accountId?: string }>(ctx, link.kind as Kind, link.id);
  return rec?.accountId ?? null;
}

const person = (name: string | null | undefined) => findAssignee(name);

async function view(ctx: HandlerCtx, t: ManualTask): Promise<TaskItem> {
  const a = person(t.assignee);
  return {
    id: t.id,
    source: "manual",
    title: t.title,
    note: t.note,
    dueDate: t.dueDate,
    status: t.status,
    link: await linkView(ctx, t.link),
    assignee: a ? { name: a.name, role: a.role, email: a.email } : null,
    events: t.events ?? [],
    accountId: await accountOf(ctx, t.link),
    rev: t.rev ?? 1,
  };
}

const addEvent = (t: ManualTask, e: TaskEvent): TaskEvent[] =>
  [...(t.events ?? []), e].slice(-MAX_TASK_EVENTS);

export const listTasks = defineEndpoint({
  name: "tasks.list",
  method: "GET",
  path: "/api/v1/tasks",
  output: taskList,
  async run(ctx) {
    const [manual, orders, contracts, assets, amendments] = await Promise.all([
      listRecords<ManualTask>(ctx, "task"),
      listRecords<Order>(ctx, "order"),
      listRecords<Contract>(ctx, "contract"),
      listRecords<Asset>(ctx, "asset"),
      listRecords<Amendment>(ctx, "amendment"),
    ]);
    // A task is about a record: a profile that cannot read that kind sees neither the suggested
    // task nor the link on a manual one (the task itself is still theirs to read).
    const { permissions } = await loadAccess(ctx);
    const readable = (l: { kind: string } | null) => !l || permissions.has(`${l.kind}:read`);
    const auto = deriveTasks({ orders, contracts, assets, amendments, today: todayIso() }).filter(
      (t) => readable(t.link),
    );
    const mine = await Promise.all(manual.map((t) => view(ctx, t)));
    return json({
      data: [
        ...auto,
        ...mine.map((t) => (readable(t.link) ? t : { ...t, link: null, accountId: null })),
      ],
      today: todayIso(),
    });
  },
});

export const taskFields = {
  title: z.string().trim().min(1).max(120),
  note: z.string().trim().max(500),
  dueDate: isoDate.nullable(),
  link: linkSchema.nullable(),
  assignee: z.enum(ASSIGNEE_NAMES).nullable(),
};

export const createTask = defineEndpoint({
  name: "tasks.create",
  method: "POST",
  path: "/api/v1/tasks",
  output: task,
  input: z.strictObject({
    title: taskFields.title,
    note: taskFields.note.optional(),
    dueDate: taskFields.dueDate.optional(),
    link: taskFields.link.optional(),
    assignee: taskFields.assignee.optional(),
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
      assignee: input.assignee ?? null,
      events: input.assignee
        ? [{ at: t, type: "assigned", title: `Assigned to ${input.assignee}` }]
        : [],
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
  output: task,
  input: z
    .strictObject({
      title: taskFields.title.optional(),
      note: taskFields.note.optional(),
      dueDate: taskFields.dueDate.optional(),
      status: z.enum(["open", "done"]).optional(),
      assignee: taskFields.assignee.optional(),
      rev: revField,
    })
    .refine((v) => Object.keys(v).some((k) => k !== "rev"), "Provide at least one field to change"),
  async run(ctx, input) {
    const task = await getRecord<ManualTask>(ctx, "task", ctx.params.id!);
    if (!task) throw notFound("Task");
    expectRev(ctx, "task", task, input.rev);
    const t = now();
    const next: ManualTask = {
      ...task,
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.note !== undefined ? { note: input.note } : {}),
      ...(input.dueDate !== undefined ? { dueDate: input.dueDate } : {}),
      ...(input.assignee !== undefined && input.assignee !== (task.assignee ?? null)
        ? {
            assignee: input.assignee,
            events: addEvent(task, {
              at: t,
              type: "assigned",
              title: input.assignee ? `Assigned to ${input.assignee}` : "Unassigned",
              detail: task.assignee ? `Was ${task.assignee}` : undefined,
            }),
          }
        : {}),
      ...(input.status !== undefined
        ? { status: input.status, completedAt: input.status === "done" ? t : null }
        : {}),
      updatedAt: t,
    };
    await putRecord(ctx, "task", next, false);
    return json(await view(ctx, next));
  },
});

/**
 * POST /api/v1/tasks/:id/remind : remind the assignee. This is a demo: the email is composed and logged on
 * the task, and returned so the UI can show it, but nothing leaves the server.
 */
export const remindTask = defineEndpoint({
  name: "tasks.remind",
  method: "POST",
  path: "/api/v1/tasks/:id/remind",
  output: taskReminder,
  input: z.strictObject({ message: z.string().trim().max(300).optional() }),
  async run(ctx, input) {
    const task = await getRecord<ManualTask>(ctx, "task", ctx.params.id!);
    if (!task) throw notFound("Task");
    const to = person(task.assignee);
    if (!to)
      throw new ApiError(409, "no_assignee", "Assign the task to someone before reminding them");
    if (task.status === "done")
      throw new ApiError(409, "task_done", "This task is done. Reopen it to send a reminder.");
    const sent = (task.events ?? []).filter((e) => e.type === "reminded").length;
    if (sent >= MAX_REMINDERS_PER_TASK)
      throw new ApiError(
        409,
        "limit_reached",
        `At most ${MAX_REMINDERS_PER_TASK} reminders per task in a demo session`,
      );
    const t = now();
    const email = reminderEmail(task, to, input.message);
    const next: ManualTask = {
      ...task,
      events: addEvent(task, {
        at: t,
        type: "reminded",
        title: `Reminder to ${to.name}`,
        detail: input.message || undefined,
      }),
      updatedAt: t,
    };
    await putRecord(ctx, "task", next, false);
    return json({ task: await view(ctx, next), email, simulated: true });
  },
});

export const deleteTask = defineEndpoint({
  name: "tasks.delete",
  method: "DELETE",
  path: "/api/v1/tasks/:id",
  output: ok,
  async run(ctx) {
    if (!(await getRecord<ManualTask>(ctx, "task", ctx.params.id!))) throw notFound("Task");
    await deleteRecord(ctx, "task", ctx.params.id!);
    return json({ ok: true });
  },
});
