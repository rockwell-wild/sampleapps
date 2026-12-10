"use client";

import { StatusChip } from "@/components/ui/status-chip";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { DataList, type BulkAction, type Column } from "@/components/q2c/data-list";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/field";
import { apiFetch } from "@/lib/api/client";
import { TaskDetail } from "@/components/q2c/task-detail";
import { useToasts } from "@/lib/q2c/toasts";
import type { TaskItem } from "@/lib/tasks/types";
import { ListStatus } from "@/components/q2c/list-status";

interface Option {
  kind: "order" | "contract";
  id: string;
  label: string;
}

type Draft = { id: string | null; title: string; dueDate: string; note: string; link: string };
const EMPTY: Draft = { id: null, title: "", dueDate: "", note: "", link: "" };

const dueState = (t: TaskItem, today: string) =>
  t.status === "done" || !t.dueDate
    ? null
    : t.dueDate < today
      ? "overdue"
      : t.dueDate === today
        ? "today"
        : null;

export function TasksView() {
  const [tasks, setTasks] = useState<TaskItem[] | null>(null);
  const [today, setToday] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [options, setOptions] = useState<Option[]>([]);
  const [busy, setBusy] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const push = useToasts((s) => s.push);

  const load = useCallback(
    () =>
      apiFetch<{ data: TaskItem[]; today: string }>("/api/v1/tasks")
        .then((r) => {
          setTasks(r.data);
          setToday(r.today);
          setError(null);
        })
        .catch((e) => setError(e instanceof Error ? e.message : "Failed to load tasks")),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function openDialog(d: Draft) {
    setFormError(null);
    setDraft(d);
    if (options.length === 0) {
      try {
        const [o, c] = await Promise.all([
          apiFetch<{ data: Array<{ id: string; number: string }> }>("/api/v1/orders"),
          apiFetch<{ data: Array<{ id: string; number: string }> }>("/api/v1/contracts"),
        ]);
        setOptions([
          ...o.data.map((r) => ({ kind: "order" as const, id: r.id, label: r.number })),
          ...c.data.map((r) => ({ kind: "contract" as const, id: r.id, label: r.number })),
        ]);
      } catch {
        /* the related-record list is optional */
      }
    }
  }

  async function save() {
    if (!draft) return;
    setBusy(true);
    setFormError(null);
    const link = options.find((o) => `${o.kind}:${o.id}` === draft.link);
    try {
      if (draft.id)
        await apiFetch(`/api/v1/tasks/${draft.id}`, {
          method: "PATCH",
          body: { title: draft.title, note: draft.note, dueDate: draft.dueDate || null },
        });
      else
        await apiFetch("/api/v1/tasks", {
          method: "POST",
          body: {
            title: draft.title,
            note: draft.note,
            dueDate: draft.dueDate || null,
            link: link ? { kind: link.kind, id: link.id } : null,
          },
        });
      setDraft(null);
      await load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Could not save the task.");
    } finally {
      setBusy(false);
    }
  }

  async function toggle(t: TaskItem) {
    try {
      await apiFetch(`/api/v1/tasks/${t.id}`, {
        method: "PATCH",
        body: { status: t.status === "done" ? "open" : "done" },
      });
    } catch (e) {
      push({ message: e instanceof Error ? e.message : "Could not update the task." });
    }
    await load();
  }

  async function remove(t: TaskItem) {
    try {
      await apiFetch(`/api/v1/tasks/${t.id}`, { method: "DELETE" });
    } catch (e) {
      push({ message: e instanceof Error ? e.message : "Could not delete the task." });
      return;
    }
    await load();
    push({
      message: "Task deleted.",
      action: {
        label: "Undo",
        run: async () => {
          try {
            await apiFetch("/api/v1/tasks", {
              method: "POST",
              body: {
                title: t.title,
                note: t.note,
                dueDate: t.dueDate,
                link: t.link ? { kind: t.link.kind, id: t.link.id } : null,
                assignee: t.assignee?.name ?? null,
              },
            });
          } catch {
            push({ message: "Could not bring the task back." });
          }
          await load();
        },
      },
    });
  }

  const open = (tasks ?? []).filter((t) => t.status === "open");
  const overdue = open.filter((t) => dueState(t, today) === "overdue").length;

  const eachTask = async (list: TaskItem[], run: (t: TaskItem) => Promise<unknown>) => {
    let ok = 0;
    for (const t of list) {
      try {
        await run(t);
        ok++;
      } catch {
        /* counted below */
      }
    }
    await load();
    return { ok, failed: list.length - ok };
  };
  const bulk: BulkAction<TaskItem>[] = (
    [
      ["done", "Mark done", "open", "marked done"],
      ["reopen", "Reopen", "done", "reopened"],
    ] as const
  ).map(([id, label, from, past]) => ({
    id,
    label,
    eligible: (t: TaskItem) => t.source === "manual" && t.status === from,
    run: async (list: TaskItem[]) => {
      const r = await eachTask(list, (t) =>
        apiFetch(`/api/v1/tasks/${t.id}`, {
          method: "PATCH",
          body: { status: id === "done" ? "done" : "open" },
        }),
      );
      return `${r.ok} ${past}${r.failed ? `, ${r.failed} failed` : ""}.`;
    },
  }));
  bulk.push({
    id: "delete",
    label: "Delete",
    eligible: (t) => t.source === "manual",
    confirm: (n) => `Delete ${n} task${n === 1 ? "" : "s"}? This cannot be undone.`,
    run: async (list) => {
      const r = await eachTask(list, (t) =>
        apiFetch(`/api/v1/tasks/${t.id}`, { method: "DELETE" }),
      );
      return `${r.ok} deleted${r.failed ? `, ${r.failed} failed` : ""}.`;
    },
  });

  const columns: Column<TaskItem>[] = [
    {
      id: "title",
      header: "Task",
      sort: (t) => t.title,
      cell: (t) => (
        <span className="flex items-start gap-3">
          {t.source === "manual" ? (
            <input
              type="checkbox"
              className="mt-0.5 size-5 shrink-0"
              checked={t.status === "done"}
              onChange={() => void toggle(t)}
              aria-label={`${t.status === "done" ? "Reopen" : "Mark done"}: ${t.title}`}
            />
          ) : (
            <span className="mt-0.5 size-5 shrink-0" aria-hidden />
          )}
          <span className={t.status === "done" ? "text-muted-foreground line-through" : undefined}>
            {t.source === "manual" ? (
              <button
                type="button"
                className="text-left font-medium underline-offset-2 hover:underline"
                onClick={() => setDetailId(t.id)}
                aria-haspopup="dialog"
              >
                {t.title}
              </button>
            ) : (
              t.title
            )}
            {t.assignee ? (
              <span className="block text-xs font-normal text-muted-foreground">
                Assigned to {t.assignee.name}
              </span>
            ) : null}
            {t.note ? (
              <span className="block text-xs font-normal text-muted-foreground">{t.note}</span>
            ) : null}
          </span>
        </span>
      ),
      text: (t) => t.title,
    },
    {
      id: "source",
      header: "Type",
      sort: (t) => t.source,
      text: (t) => (t.source === "auto" ? "Needs attention" : "Mine"),
      cell: (t) => <StatusChip status={t.source === "auto" ? "Needs attention" : "Mine"} />,
    },
    {
      id: "related",
      header: "Related",
      sort: (t) => t.link?.label ?? "",
      cell: (t) =>
        t.link ? (
          <Link href={t.link.href} className="text-link underline">
            {t.link.label}
          </Link>
        ) : (
          ""
        ),
    },
    {
      id: "due",
      header: "Due",
      sort: (t) => t.dueDate ?? "9999-12-31",
      text: (t) => t.dueDate ?? "",
      cell: (t) => {
        const s = dueState(t, today);
        return (
          <span className={s === "overdue" ? "font-medium text-danger" : undefined}>
            {t.dueDate ?? ""}
            {s === "overdue" ? " (overdue)" : s === "today" ? " (today)" : ""}
          </span>
        );
      },
    },
    {
      id: "status",
      header: "Status",
      sort: (t) => t.status,
      text: (t) => (t.status === "done" ? "Done" : "Open"),
      cell: (t) => (t.status === "done" ? "Done" : "Open"),
    },
    {
      id: "actions",
      header: "Actions",
      cell: (t) =>
        t.source === "manual" ? (
          <span className="flex gap-1">
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                void openDialog({
                  id: t.id,
                  title: t.title,
                  dueDate: t.dueDate ?? "",
                  note: t.note,
                  link: t.link ? `${t.link.kind}:${t.link.id}` : "",
                })
              }
            >
              <Pencil aria-hidden className="size-4" /> Edit
              <span className="sr-only"> {t.title}</span>
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void remove(t)}>
              <Trash2 aria-hidden className="size-4" /> Delete
              <span className="sr-only"> {t.title}</span>
            </Button>
          </span>
        ) : (
          ""
        ),
    },
  ];

  return (
    <>
      <Breadcrumbs items={[{ label: "Quote-to-Cash" }, { label: "Tasks" }]} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Tasks</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            What is waiting on you. Items marked Needs attention come from your records and clear
            themselves when the record moves on. Add your own below.
          </p>
        </div>
        <Button onClick={() => void openDialog(EMPTY)}>
          <Plus aria-hidden className="size-4" /> New task
        </Button>
      </div>
      <ListStatus
        loading={tasks === null}
        error={error}
        noun="tasks"
        onRetry={() => {
          setError(null);
          void load();
        }}
      />
      {tasks ? (
        <p className="mt-4 text-sm" data-testid="task-summary">
          <strong>{open.length}</strong> open
          {overdue ? (
            <>
              , <strong className="text-danger">{overdue}</strong> overdue
            </>
          ) : null}
        </p>
      ) : null}
      {tasks && tasks.length === 0 ? (
        <p className="mt-4 text-muted-foreground" data-testid="tasks-empty">
          Nothing to do right now. Create an order or add a task of your own.
        </p>
      ) : null}
      {tasks && tasks.length > 0 ? (
        <DataList
          storageKey="tasks"
          rows={tasks}
          columns={columns}
          rowKey={(t) => t.id}
          caption="Tasks in this demo session"
          testId="tasks-table"
          exportName="tasks"
          bulk={bulk}
          defaultSort={{ id: "due", dir: "asc" }}
          filter={{
            label: "Filter by status",
            get: (t) => t.status,
            options: [
              { value: "open", label: "Open" },
              { value: "done", label: "Done" },
            ],
          }}
        />
      ) : null}

      <TaskDetail
        task={tasks?.find((t) => t.id === detailId) ?? null}
        onClose={() => setDetailId(null)}
        onChanged={load}
        onEdit={(t) => {
          setDetailId(null);
          void openDialog({
            id: t.id,
            title: t.title,
            dueDate: t.dueDate ?? "",
            note: t.note,
            link: t.link ? `${t.link.kind}:${t.link.id}` : "",
          });
        }}
      />

      <Dialog
        open={draft !== null}
        onClose={() => setDraft(null)}
        title={draft?.id ? "Edit task" : "New task"}
      >
        {draft ? (
          <form
            noValidate
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <Field id="task-title" label="Title">
              {(p) => (
                <Input
                  {...p}
                  maxLength={120}
                  value={draft.title}
                  onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                  autoFocus
                />
              )}
            </Field>
            <Field id="task-due" label="Due date (optional)">
              {(p) => (
                <Input
                  {...p}
                  type="date"
                  value={draft.dueDate}
                  onChange={(e) => setDraft({ ...draft, dueDate: e.target.value })}
                />
              )}
            </Field>
            {!draft.id ? (
              <Field id="task-link" label="Related record (optional)">
                {(p) => (
                  <Select
                    {...p}
                    value={draft.link}
                    onChange={(e) => setDraft({ ...draft, link: e.target.value })}
                  >
                    <option value="">None</option>
                    {options.map((o) => (
                      <option key={`${o.kind}:${o.id}`} value={`${o.kind}:${o.id}`}>
                        {o.kind === "order" ? "Order" : "Contract"} {o.label}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            ) : null}
            <Field id="task-note" label="Note (optional)">
              {(p) => (
                <Input
                  {...p}
                  maxLength={500}
                  value={draft.note}
                  onChange={(e) => setDraft({ ...draft, note: e.target.value })}
                />
              )}
            </Field>
            {formError ? (
              <p role="alert" className="text-sm text-danger">
                {formError}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setDraft(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? "Saving…" : draft.id ? "Save task" : "Add task"}
              </Button>
            </div>
          </form>
        ) : null}
      </Dialog>
    </>
  );
}
