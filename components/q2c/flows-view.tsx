"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Pencil, Plus, Trash2, X } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/field";
import { apiFetch } from "@/lib/api/client";
import { formatWhen } from "@/components/q2c/contract/bubbles";
import type { Delivery } from "@/lib/obligations/webhooks";
import type { RunEntry } from "@/lib/obligations/engine";
import {
  ACTION_LABEL,
  EVENTS,
  EVENT_LABEL,
  OPS,
  OP_LABEL,
  describeFlow,
  fieldsFor,
  isObligationEvent,
  type Condition,
  type Flow,
  type FlowAction,
  type FlowEvent,
} from "@/lib/obligations/flows";
import {
  OBLIGATION_STATUSES,
  OBLIGATION_TYPES,
  OWNERS,
  PRIORITIES,
  STATUS_LABEL,
  TYPE_LABEL,
} from "@/lib/obligations/types";
import { useToasts } from "@/lib/q2c/toasts";

type Draft = Pick<Flow, "name" | "event" | "toStatus" | "conditions" | "actions"> & {
  id: string | null;
};

const newAction = (type: FlowAction["type"]): FlowAction => {
  switch (type) {
    case "create_obligation":
      return {
        type,
        title: "",
        obType: "deliverable",
        owner: "Account manager",
        priority: "normal",
        dueOffsetDays: 14,
        dueFrom: "today",
      };
    case "set_owner":
      return { type, owner: "Legal" };
    case "set_priority":
      return { type, priority: "high" };
    case "set_status":
      return { type, status: "in_progress" };
    case "create_task":
      return { type, title: "", dueOffsetDays: 3 };
    case "webhook":
      return { type, url: null };
  }
};

const EMPTY: Draft = {
  id: null,
  name: "",
  event: "contract_signed",
  toStatus: null,
  conditions: [],
  actions: [newAction("create_obligation")],
};

function Opts({ values }: { values: ReadonlyArray<readonly [string, string]> }) {
  return (
    <>
      {values.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </>
  );
}
const plain = (vs: readonly string[]) => vs.map((v) => [v, v] as const);

export function FlowsView() {
  const [flows, setFlows] = useState<Flow[] | null>(null);
  const [log, setLog] = useState<RunEntry[]>([]);
  const [hooks, setHooks] = useState<Delivery[]>([]);
  const [hosts, setHosts] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const push = useToasts((s) => s.push);

  const load = useCallback(
    () =>
      Promise.all([
        apiFetch<{ data: Flow[]; log: RunEntry[] }>("/api/v1/flows"),
        apiFetch<{ data: Delivery[]; allowedHosts: string[] }>("/api/v1/webhooks"),
      ])
        .then(([r, w]) => {
          setFlows(r.data);
          setLog(r.log);
          setHooks(w.data);
          setHosts(w.allowedHosts);
          setError(null);
        })
        .catch((e) => setError(e instanceof Error ? e.message : "Failed to load flows")),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    if (!draft) return;
    setBusy(true);
    setFormError(null);
    const body = {
      name: draft.name,
      event: draft.event,
      toStatus: draft.event === "obligation_status_changed" ? draft.toStatus : null,
      conditions: draft.conditions,
      actions: draft.actions,
    };
    try {
      if (draft.id) await apiFetch(`/api/v1/flows/${draft.id}`, { method: "PATCH", body });
      else await apiFetch("/api/v1/flows", { method: "POST", body });
      setDraft(null);
      await load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Could not save the flow.");
    } finally {
      setBusy(false);
    }
  }

  async function patch(f: Flow, body: object) {
    try {
      await apiFetch(`/api/v1/flows/${f.id}`, { method: "PATCH", body });
    } catch (e) {
      push({ message: e instanceof Error ? e.message : "Could not update the flow." });
    }
    await load();
  }

  async function remove(f: Flow) {
    try {
      await apiFetch(`/api/v1/flows/${f.id}`, { method: "DELETE" });
    } catch (e) {
      push({ message: e instanceof Error ? e.message : "Could not delete the flow." });
      return;
    }
    await load();
    push({
      message: `"${f.name}" deleted.`,
      action: {
        label: "Undo",
        run: async () => {
          await apiFetch("/api/v1/flows", {
            method: "POST",
            body: {
              name: f.name,
              enabled: f.enabled,
              event: f.event,
              toStatus: f.toStatus,
              conditions: f.conditions,
              actions: f.actions,
            },
          }).catch(() => push({ message: "Could not bring the flow back." }));
          await load();
        },
      },
    });
  }

  async function restoreStarters() {
    try {
      const r = await apiFetch<{ added: number }>("/api/v1/flows/starter", { method: "POST" });
      push({
        message: r.added ? `${r.added} starter flows added.` : "All starter flows are here.",
      });
    } catch (e) {
      push({ message: e instanceof Error ? e.message : "Could not add starter flows." });
    }
    await load();
  }

  const setCond = (i: number, c: Partial<Condition>) =>
    draft &&
    setDraft({
      ...draft,
      conditions: draft.conditions.map((x, j) => (j === i ? { ...x, ...c } : x)),
    });
  const setAct = (i: number, a: Partial<FlowAction>) =>
    draft &&
    setDraft({
      ...draft,
      actions: draft.actions.map((x, j) => (j === i ? ({ ...x, ...a } as FlowAction) : x)),
    });

  const eventActions = (e: FlowEvent): FlowAction["type"][] =>
    isObligationEvent(e)
      ? ["create_obligation", "set_owner", "set_priority", "set_status", "create_task", "webhook"]
      : ["create_obligation", "create_task", "webhook"];

  return (
    <>
      <Breadcrumbs
        items={[
          { label: "Quote-to-Cash" },
          { label: "Obligations", href: "/quote-to-cash/obligations" },
          { label: "Flows" },
        ]}
      />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Flows</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            If this, then that. A flow watches for an event, checks its conditions and routes the
            work: it can create obligations, reassign them, change them or add a task.{" "}
            <Link href="/quote-to-cash/obligations" className="text-link underline">
              Back to obligations
            </Link>
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => void restoreStarters()}>
            Add starter flows
          </Button>
          <Button
            onClick={() => {
              setFormError(null);
              setDraft(EMPTY);
            }}
          >
            <Plus aria-hidden className="size-4" /> New flow
          </Button>
        </div>
      </div>
      {error ? (
        <p role="alert" className="mt-4 text-danger">
          {error}
        </p>
      ) : null}
      {flows && flows.length === 0 ? (
        <p className="mt-4 text-muted-foreground" data-testid="flows-empty">
          No flows yet. Add the starter flows or build your own.
        </p>
      ) : null}
      <ul className="mt-5 grid gap-3" data-testid="flow-list">
        {(flows ?? []).map((f) => (
          <li key={f.id} className="rounded-xl border border-border bg-card p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1 basis-64">
                <h2 className="text-base font-semibold">{f.name}</h2>
                <p className="mt-1 text-sm text-muted-foreground">{describeFlow(f)}</p>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <label className="mr-2 flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-4"
                    checked={f.enabled}
                    onChange={(e) => void patch(f, { enabled: e.target.checked })}
                  />
                  On<span className="sr-only">: {f.name}</span>
                </label>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setFormError(null);
                    setDraft({
                      id: f.id,
                      name: f.name,
                      event: f.event,
                      toStatus: f.toStatus,
                      conditions: f.conditions,
                      actions: f.actions,
                    });
                  }}
                >
                  <Pencil aria-hidden className="size-4" /> Edit
                  <span className="sr-only"> {f.name}</span>
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void remove(f)}>
                  <Trash2 aria-hidden className="size-4" /> Delete
                  <span className="sr-only"> {f.name}</span>
                </Button>
              </div>
            </div>
          </li>
        ))}
      </ul>

      <section aria-labelledby="runlog-h" className="mt-8">
        <h2 id="runlog-h" className="text-lg font-semibold">
          Run log
        </h2>
        {log.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground" data-testid="runlog-empty">
            Nothing has fired yet. Sign a contract or change an obligation and it shows up here.
          </p>
        ) : (
          <ol className="mt-3 grid gap-2" data-testid="run-log">
            {log.map((r) => (
              <li key={r.id} className="rounded-lg border border-border p-3 text-sm">
                <p>
                  <strong>{r.flowName}</strong>
                  <span className="text-muted-foreground">
                    {" "}
                    · {EVENT_LABEL[r.event].toLowerCase()} · {r.subject} · {formatWhen(r.at)}
                  </span>
                </p>
                <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                  {r.results.map((x, i) => (
                    <li key={i}>{x}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section aria-labelledby="hooks-h" className="mt-8">
        <h2 id="hooks-h" className="text-lg font-semibold">
          Webhook deliveries
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Each delivery is JSON with an HMAC SHA-256 signature over the timestamp and body, sent in{" "}
          <code>X-Webhook-Signature-256</code>, so a receiver can verify where it came from.
        </p>
        {hooks.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground" data-testid="webhooks-empty">
            Nothing sent yet. Add a webhook action to a flow, or send an order to the CRM and ERP
            from its page.
          </p>
        ) : (
          <ol className="mt-3 grid gap-2" data-testid="webhook-list">
            {hooks.map((h) => (
              <li key={h.id} className="rounded-lg border border-border p-3 text-sm">
                <details>
                  <summary className="cursor-pointer">
                    <strong>{h.flowName}</strong>
                    <span className="text-muted-foreground">
                      {" "}
                      to {h.target} · {h.outcome}
                      {h.httpStatus ? ` (${h.httpStatus})` : h.error ? `: ${h.error}` : ""} ·{" "}
                      {formatWhen(h.at)}
                    </span>
                  </summary>
                  <pre className="mt-2 overflow-x-auto rounded bg-muted p-2 text-xs">
                    {JSON.stringify(JSON.parse(h.body), null, 2)}
                  </pre>
                  <p className="mt-1 break-all text-xs text-muted-foreground">
                    X-Webhook-Timestamp: {h.timestamp}
                    <br />
                    X-Webhook-Signature-256: sha256={h.signature}
                  </p>
                </details>
              </li>
            ))}
          </ol>
        )}
      </section>

      <Dialog
        open={draft !== null}
        onClose={() => setDraft(null)}
        title={draft?.id ? "Edit flow" : "New flow"}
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
            <Field id="flow-name" label="Name">
              {(p) => (
                <Input
                  {...p}
                  maxLength={80}
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  autoFocus
                />
              )}
            </Field>
            <Field id="flow-event" label="When">
              {(p) => (
                <Select
                  {...p}
                  value={draft.event}
                  onChange={(e) => {
                    const event = e.target.value as FlowEvent;
                    setDraft({
                      ...draft,
                      event,
                      toStatus: null,
                      conditions: [],
                      actions: draft.actions.filter((a) => eventActions(event).includes(a.type)),
                    });
                  }}
                >
                  <Opts values={EVENTS.map((e) => [e, EVENT_LABEL[e]] as const)} />
                </Select>
              )}
            </Field>
            {draft.event === "obligation_status_changed" ? (
              <Field id="flow-to" label="Changes to">
                {(p) => (
                  <Select
                    {...p}
                    value={draft.toStatus ?? ""}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        toStatus: (e.target.value || null) as Draft["toStatus"],
                      })
                    }
                  >
                    <option value="">Any status</option>
                    <Opts values={OBLIGATION_STATUSES.map((s) => [s, STATUS_LABEL[s]] as const)} />
                  </Select>
                )}
              </Field>
            ) : null}

            <fieldset className="grid gap-2">
              <legend className="text-sm font-medium">Only if (all of these)</legend>
              {draft.conditions.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Always. Add a condition to narrow it.
                </p>
              ) : null}
              {draft.conditions.map((c, i) => {
                const def = fieldsFor(draft.event).find((f) => f.id === c.field);
                return (
                  <div key={i} className="flex flex-wrap items-center gap-2">
                    <Select
                      aria-label={`Condition ${i + 1} field`}
                      className="w-auto min-w-36 flex-1"
                      value={c.field}
                      onChange={(e) => setCond(i, { field: e.target.value, value: "" })}
                    >
                      <Opts values={fieldsFor(draft.event).map((f) => [f.id, f.label] as const)} />
                    </Select>
                    <Select
                      aria-label={`Condition ${i + 1} operator`}
                      className="w-auto"
                      value={c.op}
                      onChange={(e) => setCond(i, { op: e.target.value as Condition["op"] })}
                    >
                      <Opts
                        values={OPS.filter(
                          (o) => def?.numeric || o === "eq" || o === "neq" || o === "contains",
                        ).map((o) => [o, OP_LABEL[o]] as const)}
                      />
                    </Select>
                    {def?.options ? (
                      <Select
                        aria-label={`Condition ${i + 1} value`}
                        className="w-auto min-w-32 flex-1"
                        value={c.value}
                        onChange={(e) => setCond(i, { value: e.target.value })}
                      >
                        <option value="">Choose…</option>
                        <Opts values={def.options} />
                      </Select>
                    ) : (
                      <Input
                        aria-label={`Condition ${i + 1} value`}
                        className="w-auto min-w-28 flex-1"
                        value={c.value}
                        maxLength={80}
                        onChange={(e) => setCond(i, { value: e.target.value })}
                      />
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setDraft({
                          ...draft,
                          conditions: draft.conditions.filter((_, j) => j !== i),
                        })
                      }
                    >
                      <X aria-hidden className="size-4" />
                      <span className="sr-only">Remove condition {i + 1}</span>
                    </Button>
                  </div>
                );
              })}
              {draft.conditions.length < 5 ? (
                <div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const f = fieldsFor(draft.event)[0]!;
                      setDraft({
                        ...draft,
                        conditions: [
                          ...draft.conditions,
                          { field: f.id, op: f.numeric ? "gte" : "eq", value: "" },
                        ],
                      });
                    }}
                  >
                    <Plus aria-hidden className="size-4" /> Add condition
                  </Button>
                </div>
              ) : null}
            </fieldset>

            <fieldset className="grid gap-3">
              <legend className="text-sm font-medium">Then</legend>
              {draft.actions.map((a, i) => (
                <div key={i} className="grid gap-2 rounded-lg border border-border p-3">
                  <div className="flex items-center gap-2">
                    <Select
                      aria-label={`Action ${i + 1}`}
                      value={a.type}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          actions: draft.actions.map((x, j) =>
                            j === i ? newAction(e.target.value as FlowAction["type"]) : x,
                          ),
                        })
                      }
                    >
                      <Opts
                        values={eventActions(draft.event).map((t) => [t, ACTION_LABEL[t]] as const)}
                      />
                    </Select>
                    {draft.actions.length > 1 ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setDraft({ ...draft, actions: draft.actions.filter((_, j) => j !== i) })
                        }
                      >
                        <X aria-hidden className="size-4" />
                        <span className="sr-only">Remove action {i + 1}</span>
                      </Button>
                    ) : null}
                  </div>
                  {a.type === "create_obligation" || a.type === "create_task" ? (
                    <Input
                      aria-label={`Action ${i + 1} title`}
                      placeholder={
                        draft.event === "contract_signed"
                          ? "Title, for example Hold kickoff for {contract}"
                          : "Title, for example Chase {obligation}"
                      }
                      maxLength={140}
                      value={a.title}
                      onChange={(e) => setAct(i, { title: e.target.value })}
                    />
                  ) : null}
                  {a.type === "create_obligation" ? (
                    <div className="grid gap-2 sm:grid-cols-2">
                      <Select
                        aria-label={`Action ${i + 1} type`}
                        value={a.obType}
                        onChange={(e) => setAct(i, { obType: e.target.value as typeof a.obType })}
                      >
                        <Opts values={OBLIGATION_TYPES.map((t) => [t, TYPE_LABEL[t]] as const)} />
                      </Select>
                      <Select
                        aria-label={`Action ${i + 1} owner`}
                        value={a.owner}
                        onChange={(e) => setAct(i, { owner: e.target.value as typeof a.owner })}
                      >
                        <Opts values={plain(OWNERS)} />
                      </Select>
                      <Select
                        aria-label={`Action ${i + 1} priority`}
                        value={a.priority}
                        onChange={(e) =>
                          setAct(i, { priority: e.target.value as typeof a.priority })
                        }
                      >
                        <Opts values={plain(PRIORITIES)} />
                      </Select>
                      <div className="flex items-center gap-2 text-sm">
                        <Input
                          aria-label={`Action ${i + 1} days`}
                          type="number"
                          className="w-20"
                          value={a.dueOffsetDays}
                          onChange={(e) => setAct(i, { dueOffsetDays: Number(e.target.value) })}
                        />
                        <Select
                          aria-label={`Action ${i + 1} due from`}
                          value={a.dueFrom}
                          onChange={(e) =>
                            setAct(i, { dueFrom: e.target.value as typeof a.dueFrom })
                          }
                        >
                          <option value="today">days from today</option>
                          {draft.event === "contract_signed" ? (
                            <option value="term_end">days from term end</option>
                          ) : null}
                        </Select>
                      </div>
                    </div>
                  ) : null}
                  {a.type === "create_task" ? (
                    <div className="flex items-center gap-2 text-sm">
                      <Input
                        aria-label={`Action ${i + 1} days`}
                        type="number"
                        className="w-20"
                        value={a.dueOffsetDays}
                        onChange={(e) => setAct(i, { dueOffsetDays: Number(e.target.value) })}
                      />
                      days from today
                    </div>
                  ) : null}
                  {a.type === "webhook" ? (
                    <div className="grid gap-2">
                      <Select
                        aria-label={`Action ${i + 1} destination`}
                        value={a.url === null ? "inbox" : "url"}
                        onChange={(e) =>
                          setAct(i, { url: e.target.value === "inbox" ? null : "https://" })
                        }
                      >
                        <option value="inbox">Demo inbox (shown below)</option>
                        {hosts.length ? <option value="url">An allowed https URL</option> : null}
                      </Select>
                      {a.url !== null ? (
                        <>
                          <Input
                            aria-label={`Action ${i + 1} URL`}
                            type="url"
                            maxLength={300}
                            value={a.url}
                            onChange={(e) => setAct(i, { url: e.target.value })}
                          />
                          <p className="text-xs text-muted-foreground">
                            Allowed hosts: {hosts.join(", ")}
                          </p>
                        </>
                      ) : (
                        <p className="text-xs text-muted-foreground">
                          Real URLs are off unless the deployment lists hosts in
                          WEBHOOK_ALLOWED_HOSTS, so a visitor cannot aim the server at an internal
                          address.
                        </p>
                      )}
                    </div>
                  ) : null}
                  {a.type === "set_owner" ? (
                    <Select
                      aria-label={`Action ${i + 1} owner`}
                      value={a.owner}
                      onChange={(e) => setAct(i, { owner: e.target.value as typeof a.owner })}
                    >
                      <Opts values={plain(OWNERS)} />
                    </Select>
                  ) : null}
                  {a.type === "set_priority" ? (
                    <Select
                      aria-label={`Action ${i + 1} priority`}
                      value={a.priority}
                      onChange={(e) => setAct(i, { priority: e.target.value as typeof a.priority })}
                    >
                      <Opts values={plain(PRIORITIES)} />
                    </Select>
                  ) : null}
                  {a.type === "set_status" ? (
                    <Select
                      aria-label={`Action ${i + 1} status`}
                      value={a.status}
                      onChange={(e) => setAct(i, { status: e.target.value as typeof a.status })}
                    >
                      <Opts
                        values={OBLIGATION_STATUSES.map((s) => [s, STATUS_LABEL[s]] as const)}
                      />
                    </Select>
                  ) : null}
                </div>
              ))}
              {draft.actions.length < 5 ? (
                <div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        actions: [
                          ...draft.actions,
                          newAction(isObligationEvent(draft.event) ? "set_owner" : "create_task"),
                        ],
                      })
                    }
                  >
                    <Plus aria-hidden className="size-4" /> Add action
                  </Button>
                </div>
              ) : null}
            </fieldset>

            <p className="rounded-lg bg-muted p-3 text-sm" aria-live="polite">
              {describeFlow(draft)}
            </p>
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
                {busy ? "Saving…" : draft.id ? "Save flow" : "Add flow"}
              </Button>
            </div>
          </form>
        ) : null}
      </Dialog>
    </>
  );
}
