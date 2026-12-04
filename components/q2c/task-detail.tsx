"use client";

import Link from "next/link";
import { Bell, Mail, Pencil } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/field";
import { apiFetch } from "@/lib/api/client";
import type { Account } from "@/lib/accounts/schema";
import { reminderEmail } from "@/lib/tasks/reminder";
import { ROSTER } from "@/lib/tasks/roster";
import { MAX_REMINDERS_PER_TASK, type TaskItem } from "@/lib/tasks/types";

type Contact = { name: string; email: string; phone: string };

/** The customer contact of the record a task is linked to, editable in place. */
function ContactEditor({ accountId, onChanged }: { accountId: string; onChanged: () => void }) {
  const [account, setAccount] = useState<Account | null>(null);
  const [c, setC] = useState<Contact | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    apiFetch<Account>(`/api/v1/accounts/${accountId}`)
      .then((a) => {
        if (!live) return;
        setAccount(a);
        setC({ ...a.billingContact });
      })
      .catch(() => live && setError("Could not load the customer contact."));
    return () => {
      live = false;
    };
  }, [accountId]);

  if (!account || !c)
    return error ? (
      <p role="alert" className="text-sm text-danger">
        {error}
      </p>
    ) : (
      <p className="text-sm text-muted-foreground">Loading the customer contact…</p>
    );

  async function save() {
    if (!c) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const a = await apiFetch<Account>(`/api/v1/accounts/${accountId}`, {
        method: "PATCH",
        body: { billingContact: c, rev: account?.rev },
      });
      setAccount(a);
      setC({ ...a.billingContact });
      setSaved(true);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the contact.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      noValidate
      className="grid gap-3"
      aria-label={`Customer contact at ${account.name}`}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <p className="text-sm text-muted-foreground">
        Billing contact at{" "}
        <Link href={`/quote-to-cash/accounts/${account.id}`} className="text-link underline">
          {account.name}
        </Link>
        . Saved to the account.
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field id="td-contact-name" label="Contact name">
          {(p) => (
            <Input
              {...p}
              maxLength={80}
              value={c.name}
              onChange={(e) => setC({ ...c, name: e.target.value })}
            />
          )}
        </Field>
        <Field id="td-contact-email" label="Contact email">
          {(p) => (
            <Input
              {...p}
              type="email"
              maxLength={120}
              value={c.email}
              onChange={(e) => setC({ ...c, email: e.target.value })}
            />
          )}
        </Field>
        <Field id="td-contact-phone" label="Contact phone">
          {(p) => (
            <Input
              {...p}
              maxLength={20}
              value={c.phone}
              onChange={(e) => setC({ ...c, phone: e.target.value })}
            />
          )}
        </Field>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      {saved ? (
        <p role="status" className="text-sm text-muted-foreground">
          Contact saved.
        </p>
      ) : null}
      <div>
        <Button type="submit" size="sm" variant="outline" disabled={busy}>
          {busy ? "Saving…" : "Save contact"}
        </Button>
      </div>
    </form>
  );
}

/**
 * Everything about one task in one place: who it is assigned to, a reminder to that person (a preview,
 * nothing is sent), the customer contact of the linked record, and the task's own history.
 */
type DetailProps = {
  task: TaskItem;
  onClose: () => void;
  onEdit: (t: TaskItem) => void;
  onChanged: () => void | Promise<void>;
};

export function TaskDetail({
  task,
  ...rest
}: Omit<DetailProps, "task"> & { task: TaskItem | null }) {
  return (
    <Dialog
      open={task !== null}
      onClose={rest.onClose}
      title={task ? task.title : "Task"}
      className="w-[min(94vw,46rem)]"
    >
      {task ? <TaskDetailBody key={task.id} task={task} {...rest} /> : null}
    </Dialog>
  );
}

function TaskDetailBody({ task, onClose, onEdit, onChanged }: DetailProps) {
  const [message, setMessage] = useState("");
  const [previewing, setPreviewing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function assign(name: string) {
    if (!task) return;
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/v1/tasks/${task.id}`, {
        method: "PATCH",
        body: { assignee: name || null },
      });
      setPreviewing(false);
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not reassign the task.");
    }
  }

  async function remind() {
    if (!task) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/v1/tasks/${task.id}/remind`, {
        method: "POST",
        body: message.trim() ? { message: message.trim() } : {},
      });
      setPreviewing(false);
      setMessage("");
      setNotice(
        `Reminder logged for ${task.assignee?.name}. This demo does not send email, so nothing left your browser session.`,
      );
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not record the reminder.");
    } finally {
      setBusy(false);
    }
  }

  const reminders = (task.events ?? []).filter((e) => e.type === "reminded").length;
  const canRemind = !!task.assignee && task.status === "open" && reminders < MAX_REMINDERS_PER_TASK;
  const email = task.assignee
    ? reminderEmail(task, task.assignee, message.trim() || undefined)
    : null;

  return (
    <div className="grid gap-6" data-testid="task-detail">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <p className="text-muted-foreground">
          {task.status === "done" ? "Done" : "Open"}
          {task.dueDate ? `, due ${task.dueDate}` : ", no due date"}
          {task.note ? `. ${task.note}` : ""}
        </p>
        <Button size="sm" variant="ghost" onClick={() => onEdit(task)}>
          <Pencil aria-hidden className="size-4" /> Edit task
        </Button>
      </div>

      <section aria-labelledby="td-assign-h" className="grid gap-3">
        <h3 id="td-assign-h" className="font-medium">
          Assignee
        </h3>
        <Field id="td-assignee" label="Assigned to">
          {(p) => (
            <Select
              {...p}
              value={task.assignee?.name ?? ""}
              onChange={(e) => void assign(e.target.value)}
            >
              <option value="">Unassigned</option>
              {ROSTER.map((r) => (
                <option key={r.name} value={r.name}>
                  {r.name}, {r.role}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={!canRemind}
            onClick={() => {
              setNotice(null);
              setPreviewing((v) => !v);
            }}
          >
            <Bell aria-hidden className="size-4" />{" "}
            {task.assignee ? `Remind ${task.assignee.name.split(" ")[0]}` : "Remind"}
          </Button>
          <span className="text-xs text-muted-foreground">
            {!task.assignee
              ? "Assign the task to someone to send a reminder."
              : task.status === "done"
                ? "Reopen the task to remind someone."
                : reminders >= MAX_REMINDERS_PER_TASK
                  ? "Reminder limit reached for this demo session."
                  : `${reminders} reminder${reminders === 1 ? "" : "s"} so far.`}
          </span>
        </div>
        {previewing && email ? (
          <div
            className="grid gap-3 rounded-lg border border-border p-3"
            data-testid="reminder-preview"
          >
            <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              <Mail aria-hidden className="size-3.5" /> Email preview, not sent
            </p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              <dt className="text-muted-foreground">To</dt>
              <dd>{email.to}</dd>
              <dt className="text-muted-foreground">Subject</dt>
              <dd>{email.subject}</dd>
            </dl>
            <pre className="whitespace-pre-wrap font-sans text-sm">{email.body}</pre>
            <Field id="td-reminder-note" label="Add a line (optional)">
              {(p) => (
                <Input
                  {...p}
                  maxLength={300}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                />
              )}
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setPreviewing(false)}>
                Cancel
              </Button>
              <Button size="sm" disabled={busy} onClick={() => void remind()}>
                {busy ? "Recording…" : "Record reminder"}
              </Button>
            </div>
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p role="status" className="text-sm text-muted-foreground">
            {notice}
          </p>
        ) : null}
      </section>

      {task.link ? (
        <section aria-labelledby="td-record-h" className="grid gap-3">
          <h3 id="td-record-h" className="font-medium">
            Linked record
          </h3>
          <p className="text-sm">
            <Link href={task.link.href} className="text-link underline">
              {task.link.label}
            </Link>
          </p>
          {task.accountId ? (
            <ContactEditor accountId={task.accountId} onChanged={() => void onChanged()} />
          ) : null}
        </section>
      ) : null}

      <section aria-labelledby="td-history-h" className="grid gap-2">
        <h3 id="td-history-h" className="font-medium">
          History
        </h3>
        {(task.events ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">No assignments or reminders yet.</p>
        ) : (
          <ol className="grid gap-1 text-sm" data-testid="task-history">
            {[...(task.events ?? [])].reverse().map((e, i) => (
              <li key={`${e.at}-${i}`}>
                <span className="text-muted-foreground">{new Date(e.at).toLocaleString()}</span>{" "}
                {e.title}
                {e.detail ? <span className="text-muted-foreground">: {e.detail}</span> : null}
              </li>
            ))}
          </ol>
        )}
      </section>
      <div className="flex justify-end">
        <Button variant="outline" onClick={onClose}>
          Close
        </Button>
      </div>
    </div>
  );
}
