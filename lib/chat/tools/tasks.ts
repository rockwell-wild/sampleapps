import "server-only";
import { tool } from "ai";
import { z } from "zod";
import { createTask, listTasks } from "@/lib/api/endpoints/tasks";
import type { TaskItem } from "@/lib/tasks/types";
import { safeText } from "../summarize";
import { type Kit, asId } from "./kit";

/** Tasks: list and create. */
export function tasksTools(k: Kit) {
  const { guarded, call } = k;
  return {
    list_tasks: tool({
      description:
        "List the visitor's open tasks: ones they wrote and ones derived from their records (what needs attention). Read-only.",
      inputSchema: z.strictObject({}),
      execute: guarded(async () =>
        call<{ data: TaskItem[]; today: string }>(listTasks, undefined, {}, (b) => ({
          data: {
            today: b.today,
            tasks: b.data
              .filter((t) => t.status === "open")
              .slice(0, 25)
              .map((t) => ({
                title: safeText(t.title, 160),
                source: t.source,
                dueDate: t.dueDate,
                related: t.link?.label ?? null,
              })),
          },
        })),
      ),
    }),

    create_task: tool({
      description:
        "Add a task to the visitor's list, optionally with a due date (YYYY-MM-DD) and a related order or contract id.",
      inputSchema: z.strictObject({
        title: z.string().trim().min(1).max(120),
        dueDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        orderId: asId.order.optional(),
        contractId: asId.contract.optional(),
      }),
      execute: guarded(
        async (i: { title: string; dueDate?: string; orderId?: string; contractId?: string }) =>
          call<TaskItem>(
            createTask,
            {
              title: i.title,
              dueDate: i.dueDate ?? null,
              link: i.contractId
                ? { kind: "contract", id: i.contractId }
                : i.orderId
                  ? { kind: "order", id: i.orderId }
                  : null,
            },
            {},
            (t) => ({ data: { id: t.id, title: safeText(t.title, 160), dueDate: t.dueDate } }),
          ),
      ),
    }),
  };
}
