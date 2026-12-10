"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { History, Pencil, Plus, Trash2 } from "lucide-react";
import { ActivityPanel } from "@/components/q2c/activity-panel";
import { HistoryPanel } from "@/components/q2c/history-panel";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { DataList, type BulkAction, type Column } from "@/components/q2c/data-list";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/field";
import { StatusChip, type Tone } from "@/components/ui/status-chip";
import { apiFetch } from "@/lib/api/client";
import {
  OBLIGATION_STATUSES,
  OBLIGATION_TYPES,
  OWNERS,
  PRIORITIES,
  PRIORITY_LABEL,
  STATUS_LABEL,
  TYPE_LABEL,
  isClosed,
  type ObligationItem,
  type ObligationStatus,
} from "@/lib/obligations/types";
import { useToasts } from "@/lib/q2c/toasts";
import { ListStatus } from "@/components/q2c/list-status";

const STATUS_TONE: Record<ObligationStatus, Tone> = {
  open: "neutral",
  in_progress: "info",
  blocked: "danger",
  done: "success",
  waived: "neutral",
};

export const ObligationStatusChip = ({ o }: { o: Pick<ObligationItem, "status" | "overdue"> }) =>
  o.overdue ? (
    <StatusChip status="Overdue" tone="danger" />
  ) : (
    <StatusChip status={STATUS_LABEL[o.status]} tone={STATUS_TONE[o.status]} />
  );

interface LinkOption {
  kind: string;
  id: string;
  label: string;
}

interface Draft {
  id: string | null;
  title: string;
  description: string;
  type: string;
  priority: string;
  owner: string;
  dueDate: string;
  link: string;
  completionNote: string;
}
const EMPTY: Draft = {
  id: null,
  title: "",
  description: "",
  type: "deliverable",
  priority: "normal",
  owner: OWNERS[0],
  dueDate: "",
  link: "",
  completionNote: "",
};

const LINK_SOURCES: Array<[string, string, string]> = [
  ["account", "Account", "/api/v1/accounts"],
  ["order", "Order", "/api/v1/orders"],
  ["contract", "Contract", "/api/v1/contracts"],
  ["asset", "Asset", "/api/v1/assets"],
  ["amendment", "Amendment", "/api/v1/amendments"],
];

export function ObligationsView() {
  const [items, setItems] = useState<ObligationItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [options, setOptions] = useState<LinkOption[]>([]);
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<ObligationItem | null>(null);
  const push = useToasts((s) => s.push);

  const load = useCallback(
    () =>
      apiFetch<{ data: ObligationItem[] }>("/api/v1/obligations")
        .then((r) => {
          setItems(r.data);
          setError(null);
        })
        .catch((e) => setError(e instanceof Error ? e.message : "Failed to load obligations")),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function openDialog(d: Draft) {
    setFormError(null);
    setDraft(d);
    if (options.length === 0) {
      const lists = await Promise.all(
        LINK_SOURCES.map(([kind, noun, path]) =>
          apiFetch<{ data: Array<{ id: string; number?: string; name?: string }> }>(path)
            .then((r) =>
              r.data.map((x) => ({
                kind,
                id: x.id,
                label: `${noun} ${x.number ?? x.name ?? x.id}`,
              })),
            )
            .catch(() => [] as LinkOption[]),
        ),
      );
      setOptions(lists.flat());
    }
  }

  async function save() {
    if (!draft) return;
    setBusy(true);
    setFormError(null);
    const link = options.find((o) => `${o.kind}:${o.id}` === draft.link);
    const common = {
      title: draft.title,
      description: draft.description,
      type: draft.type,
      priority: draft.priority,
      owner: draft.owner,
      dueDate: draft.dueDate || null,
      ...(draft.id ? { completionNote: draft.completionNote } : {}),
    };
    try {
      if (draft.id)
        await apiFetch(`/api/v1/obligations/${draft.id}`, { method: "PATCH", body: common });
      else
        await apiFetch("/api/v1/obligations", {
          method: "POST",
          body: { ...common, link: link ? { kind: link.kind, id: link.id } : null },
        });
      setDraft(null);
      await load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Could not save the obligation.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(o: ObligationItem) {
    try {
      await apiFetch(`/api/v1/obligations/${o.id}`, { method: "DELETE" });
    } catch (e) {
      push({ message: e instanceof Error ? e.message : "Could not delete the obligation." });
      return;
    }
    await load();
    push({
      message: `${o.number} deleted.`,
      action: {
        label: "Undo",
        run: async () => {
          try {
            await apiFetch("/api/v1/obligations", {
              method: "POST",
              body: {
                title: o.title,
                description: o.description,
                type: o.type,
                priority: o.priority,
                owner: o.owner,
                dueDate: o.dueDate,
                link: o.link ? { kind: o.link.kind, id: o.link.id } : null,
              },
            });
          } catch {
            push({ message: "Could not bring the obligation back." });
          }
          await load();
        },
      },
    });
  }

  const eachOne = async (list: ObligationItem[], run: (o: ObligationItem) => Promise<unknown>) => {
    let ok = 0;
    for (const o of list) {
      try {
        await run(o);
        ok++;
      } catch {
        /* counted below */
      }
    }
    await load();
    return { ok, failed: list.length - ok };
  };
  const tally = (r: { ok: number; failed: number }, past: string) =>
    `${r.ok} ${past}${r.failed ? `, ${r.failed} failed` : ""}.`;

  type Spec = [string, string, ObligationStatus, string, (o: ObligationItem) => boolean];
  const specs: Spec[] = [
    [
      "start",
      "Start",
      "in_progress",
      "started",
      (o) => o.status === "open" || o.status === "blocked",
    ],
    ["done", "Mark done", "done", "marked done", (o) => !isClosed(o.status)],
    ["waive", "Waive", "waived", "waived", (o) => !isClosed(o.status)],
    ["reopen", "Reopen", "open", "reopened", (o) => isClosed(o.status)],
  ];
  const bulk: BulkAction<ObligationItem>[] = specs.map(([id, label, status, past, eligible]) => ({
    id,
    label,
    eligible,
    run: async (list: ObligationItem[]) =>
      tally(
        await eachOne(list, (o) =>
          apiFetch(`/api/v1/obligations/${o.id}`, { method: "PATCH", body: { status } }),
        ),
        past,
      ),
  }));
  bulk.push({
    id: "delete",
    label: "Delete",
    confirm: (n) => `Delete ${n} obligation${n === 1 ? "" : "s"}? This cannot be undone.`,
    run: async (list) =>
      tally(
        await eachOne(list, (o) => apiFetch(`/api/v1/obligations/${o.id}`, { method: "DELETE" })),
        "deleted",
      ),
  });

  const live = (items ?? []).filter((o) => !isClosed(o.status));
  const overdue = live.filter((o) => o.overdue).length;
  const blocked = live.filter((o) => o.status === "blocked").length;
  const dueWeek = live.filter((o) => o.daysToDue !== null && o.daysToDue >= 0 && o.daysToDue <= 7);

  const columns: Column<ObligationItem>[] = [
    {
      id: "title",
      header: "Obligation",
      sort: (o) => o.number,
      text: (o) => `${o.number} ${o.title}`,
      cell: (o) => (
        <span className={isClosed(o.status) ? "text-muted-foreground" : undefined}>
          <span className="font-mono text-xs text-muted-foreground">{o.number}</span>{" "}
          <span className={o.status === "done" ? "line-through" : undefined}>{o.title}</span>
          {o.description ? (
            <span className="block text-xs font-normal text-muted-foreground">{o.description}</span>
          ) : null}
        </span>
      ),
    },
    {
      id: "type",
      header: "Type",
      sort: (o) => o.type,
      text: (o) => TYPE_LABEL[o.type],
      cell: (o) => TYPE_LABEL[o.type],
    },
    {
      id: "related",
      header: "Linked to",
      sort: (o) => o.link?.label ?? "",
      text: (o) => o.link?.label ?? "",
      cell: (o) =>
        o.link ? (
          <Link href={o.link.href} className="inline-flex min-h-6 items-center text-link underline">
            {o.link.label}
          </Link>
        ) : (
          ""
        ),
    },
    {
      id: "owner",
      header: "Owner",
      sort: (o) => o.owner,
      text: (o) => o.owner,
      cell: (o) => o.owner,
    },
    {
      id: "priority",
      header: "Priority",
      sort: (o) => PRIORITIES.indexOf(o.priority),
      text: (o) => PRIORITY_LABEL[o.priority],
      cell: (o) =>
        o.priority === "high" ? (
          <span className="font-medium">{PRIORITY_LABEL[o.priority]}</span>
        ) : (
          PRIORITY_LABEL[o.priority]
        ),
    },
    {
      id: "due",
      header: "Due",
      sort: (o) => o.dueDate ?? "9999-12-31",
      text: (o) => o.dueDate ?? "",
      cell: (o) => (
        <span className={o.overdue ? "font-medium text-danger" : undefined}>
          {o.dueDate ?? ""}
          {o.overdue && o.daysToDue !== null ? ` (${-o.daysToDue}d late)` : ""}
        </span>
      ),
    },
    {
      id: "status",
      header: "Status",
      sort: (o) => (o.overdue ? "0" : String(OBLIGATION_STATUSES.indexOf(o.status) + 1)),
      text: (o) => (o.overdue ? "Overdue" : STATUS_LABEL[o.status]),
      cell: (o) => <ObligationStatusChip o={o} />,
    },
    {
      id: "actions",
      header: "Actions",
      cell: (o) => (
        <span className="flex gap-1">
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              void openDialog({
                id: o.id,
                title: o.title,
                description: o.description,
                type: o.type,
                priority: o.priority,
                owner: o.owner,
                dueDate: o.dueDate ?? "",
                link: "",
                completionNote: o.completionNote,
              })
            }
          >
            <Pencil aria-hidden className="size-4" /> Edit
            <span className="sr-only"> {o.number}</span>
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setDetail(o)}>
            <History aria-hidden className="size-4" /> Details
            <span className="sr-only"> {o.number}</span>
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void remove(o)}>
            <Trash2 aria-hidden className="size-4" /> Delete
            <span className="sr-only"> {o.number}</span>
          </Button>
        </span>
      ),
    },
  ];

  return (
    <>
      <Breadcrumbs items={[{ label: "Quote-to-Cash" }, { label: "Obligations" }]} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Obligations</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            What was promised after signature, and anything else you need to track. Link an
            obligation to an account, order, contract, asset or amendment, or leave it unlinked.
          </p>
        </div>
        <div className="flex gap-2">
          <Link
            href="/quote-to-cash/obligations/flows"
            className={buttonVariants({ variant: "outline" })}
          >
            Flows
          </Link>
          <Button onClick={() => void openDialog(EMPTY)}>
            <Plus aria-hidden className="size-4" /> New obligation
          </Button>
        </div>
      </div>
      <ListStatus
        loading={items === null}
        error={error}
        noun="obligations"
        onRetry={() => {
          setError(null);
          void load();
        }}
      />
      {items ? (
        <p className="mt-4 text-sm" data-testid="obligation-summary">
          <strong>{live.length}</strong> open
          {overdue ? (
            <>
              , <strong className="text-danger">{overdue}</strong> overdue
            </>
          ) : null}
          {blocked ? <>, {blocked} blocked</> : null}
          {dueWeek.length ? <>, {dueWeek.length} due within 7 days</> : null}
        </p>
      ) : null}
      {items && items.length === 0 ? (
        <p className="mt-4 text-muted-foreground" data-testid="obligations-empty">
          No obligations yet. Add one, or open a contract and track what it commits you to.
        </p>
      ) : null}
      {items && items.length > 0 ? (
        <DataList
          storageKey="obligations"
          rows={items}
          columns={columns}
          rowKey={(o) => o.id}
          caption="Obligations in this demo session"
          testId="obligations-table"
          exportName="obligations"
          bulk={bulk}
          defaultSort={{ id: "due", dir: "asc" }}
          filter={{
            label: "Filter by status",
            get: (o) => (o.overdue ? "overdue" : o.status),
            options: [
              { value: "overdue", label: "Overdue" },
              ...OBLIGATION_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] })),
            ],
          }}
        />
      ) : null}

      <Dialog
        open={detail !== null}
        onClose={() => setDetail(null)}
        title={detail ? `${detail.number} ${detail.title}` : "Obligation"}
      >
        {detail ? (
          <div className="grid gap-4" data-testid="obligation-detail">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              {[
                ["Status", <ObligationStatusChip key="s" o={detail} />],
                ["Type", TYPE_LABEL[detail.type]],
                ["Owner", detail.owner],
                ["Priority", PRIORITY_LABEL[detail.priority]],
                ["Due", detail.dueDate ?? "None"],
                [
                  "Source",
                  detail.source === "contract"
                    ? "Contract signing"
                    : detail.source === "flow"
                      ? "A flow"
                      : "Manual",
                ],
              ].map(([k, v]) => (
                <div key={String(k)}>
                  <dt className="text-xs text-muted-foreground">{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            {detail.description ? <p className="text-sm">{detail.description}</p> : null}
            {detail.completionNote ? (
              <p className="text-sm text-muted-foreground">Completion: {detail.completionNote}</p>
            ) : null}
            <HistoryPanel history={detail.history} />
            <ActivityPanel kind="obligation" id={detail.id} />
          </div>
        ) : null}
      </Dialog>

      <Dialog
        open={draft !== null}
        onClose={() => setDraft(null)}
        title={draft?.id ? "Edit obligation" : "New obligation"}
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
            <Field id="obl-title" label="Title">
              {(p) => (
                <Input
                  {...p}
                  maxLength={140}
                  value={draft.title}
                  onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                  autoFocus
                />
              )}
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="obl-type" label="Type">
                {(p) => (
                  <Select
                    {...p}
                    value={draft.type}
                    onChange={(e) => setDraft({ ...draft, type: e.target.value })}
                  >
                    {OBLIGATION_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {TYPE_LABEL[t]}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field id="obl-owner" label="Owner">
                {(p) => (
                  <Select
                    {...p}
                    value={draft.owner}
                    onChange={(e) => setDraft({ ...draft, owner: e.target.value })}
                  >
                    {OWNERS.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field id="obl-priority" label="Priority">
                {(p) => (
                  <Select
                    {...p}
                    value={draft.priority}
                    onChange={(e) => setDraft({ ...draft, priority: e.target.value })}
                  >
                    {PRIORITIES.map((t) => (
                      <option key={t} value={t}>
                        {PRIORITY_LABEL[t]}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field id="obl-due" label="Due date (optional)">
                {(p) => (
                  <Input
                    {...p}
                    type="date"
                    value={draft.dueDate}
                    onChange={(e) => setDraft({ ...draft, dueDate: e.target.value })}
                  />
                )}
              </Field>
            </div>
            {!draft.id ? (
              <Field id="obl-link" label="Linked record (optional)">
                {(p) => (
                  <Select
                    {...p}
                    value={draft.link}
                    onChange={(e) => setDraft({ ...draft, link: e.target.value })}
                  >
                    <option value="">None</option>
                    {options.map((o) => (
                      <option key={`${o.kind}:${o.id}`} value={`${o.kind}:${o.id}`}>
                        {o.label}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            ) : null}
            {draft.id ? (
              <Field id="obl-completion" label="Completion note (optional)">
                {(p) => (
                  <Input
                    {...p}
                    maxLength={500}
                    value={draft.completionNote}
                    onChange={(e) => setDraft({ ...draft, completionNote: e.target.value })}
                  />
                )}
              </Field>
            ) : null}
            <Field id="obl-desc" label="Details (optional)">
              {(p) => (
                <Input
                  {...p}
                  maxLength={1000}
                  value={draft.description}
                  onChange={(e) => setDraft({ ...draft, description: e.target.value })}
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
                {busy ? "Saving…" : draft.id ? "Save obligation" : "Add obligation"}
              </Button>
            </div>
          </form>
        ) : null}
      </Dialog>
    </>
  );
}
