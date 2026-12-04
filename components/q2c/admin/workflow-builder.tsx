"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  CheckCircle2,
  CircleSlash,
  Play,
  Plus,
  Trash2,
  XCircle,
  Zap,
} from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { ActionEditor, ConditionEditor } from "@/components/q2c/admin/workflow-editors";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/field";
import { SortableList } from "@/components/ui/sortable-list";
import { apiFetch } from "@/lib/api/client";
import {
  ACTION_LABEL,
  ALL_EVENTS,
  EVENT_LABEL,
  OP_LABEL,
  allMatch,
  describeAction,
  describeFlow,
  fieldsFor,
  isObligationEvent,
  isRecordEvent,
  matches,
  needsObligation,
  needsRecord,
  newFlowAction,
  recordFields,
  type Condition,
  type Facts,
  type Flow,
  type FlowAction,
  type FlowEvent,
} from "@/lib/obligations/flows";
import { OBLIGATION_STATUSES, STATUS_LABEL } from "@/lib/obligations/types";
import type { RunEntry } from "@/lib/obligations/engine";
import type { ObjectDef } from "@/lib/objects/types";
import { useToasts } from "@/lib/q2c/toasts";
import { cn } from "@/lib/utils";

/** A palette block: dragging one onto the canvas, or pressing its button, adds it. */
type Block =
  | { kind: "trigger"; event: FlowEvent }
  | { kind: "condition" }
  | { kind: "action"; type: FlowAction["type"] };

interface Keyed<T> {
  key: string;
  value: T;
}
let seq = 0;
const keyed = <T,>(value: T): Keyed<T> => ({ key: `k${++seq}`, value });

const ACTION_ORDER: FlowAction["type"][] = [
  "create_task",
  "set_field",
  "create_obligation",
  "set_owner",
  "set_priority",
  "set_status",
  "webhook",
];

/** Actions that make sense for a trigger, so the palette never offers one the server would refuse. */
const actionsFor = (event: FlowEvent) =>
  ACTION_ORDER.filter((t) => {
    const a = newFlowAction(t);
    if (needsObligation(a)) return isObligationEvent(event);
    if (needsRecord(a)) return isRecordEvent(event);
    return true;
  });

/** Drag-and-drop workflow builder: trigger, conditions and actions on one canvas, over the same engine the Obligations flows use. */
export function WorkflowBuilder({ flowId }: { flowId: string | null }) {
  const router = useRouter();
  const push = useToasts((t) => t.push);
  const [loaded, setLoaded] = useState(flowId === null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [objects, setObjects] = useState<ObjectDef[]>([]);
  const [log, setLog] = useState<RunEntry[]>([]);

  const [name, setName] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [event, setEvent] = useState<FlowEvent>("contract_signed");
  const [objectId, setObjectId] = useState<string | null>(null);
  const [toStatus, setToStatus] = useState<Flow["toStatus"]>(null);
  const [conditions, setConditions] = useState<Keyed<Condition>[]>([]);
  const [actions, setActions] = useState<Keyed<FlowAction>[]>([
    keyed(newFlowAction("create_task")),
  ]);
  const [facts, setFacts] = useState<Facts>({});

  const [dragBlock, setDragBlock] = useState<Block | null>(null);
  const [over, setOver] = useState<"trigger" | "conditions" | "actions" | null>(null);

  useEffect(() => {
    let off = false;
    apiFetch<{ data: ObjectDef[] }>("/api/v1/objects")
      .then((r) => !off && setObjects(r.data))
      .catch(() => undefined);
    apiFetch<{ data: Flow[]; log: RunEntry[] }>("/api/v1/flows")
      .then((r) => {
        if (off) return;
        setLog(r.log);
        const f = flowId ? r.data.find((x) => x.id === flowId) : undefined;
        if (flowId && !f) {
          setError("Workflow not found");
          return;
        }
        if (f) {
          setName(f.name);
          setEnabled(f.enabled);
          setEvent(f.event);
          setObjectId(f.objectId ?? null);
          setToStatus(f.toStatus);
          setConditions(f.conditions.map(keyed));
          setActions(f.actions.map(keyed));
        }
        setLoaded(true);
      })
      .catch((e: unknown) => !off && setError(e instanceof Error ? e.message : "Could not load"));
    return () => {
      off = true;
    };
  }, [flowId]);

  const object = objects.find((o) => o.id === objectId) ?? null;
  const fields = useMemo(
    () => fieldsFor(event, object ? recordFields(object) : []),
    [event, object],
  );
  const available = actionsFor(event);

  function setTrigger(next: FlowEvent) {
    setEvent(next);
    setToStatus(null);
    setConditions([]);
    setFacts({});
    // Actions that do not fit the new trigger are dropped, so the canvas never holds an invalid flow.
    setActions((cur) => cur.filter((a) => actionsFor(next).includes(a.value.type)));
    if (isRecordEvent(next)) setObjectId((cur) => cur ?? objects[0]?.id ?? null);
    else setObjectId(null);
  }

  function addCondition() {
    const f = fields[0];
    if (!f) return;
    setConditions((c) => [
      ...c,
      keyed<Condition>({ field: f.id, op: "eq", value: f.options?.[0]?.[0] ?? "" }),
    ]);
  }
  function addAction(type: FlowAction["type"]) {
    if (!available.includes(type)) return;
    setActions((a) => [...a, keyed(newFlowAction(type))]);
  }
  function applyBlock(b: Block, zone: "trigger" | "conditions" | "actions") {
    if (b.kind === "trigger" && zone === "trigger") setTrigger(b.event);
    else if (b.kind === "condition" && zone === "conditions") addCondition();
    else if (b.kind === "action" && zone === "actions") addAction(b.type);
  }

  const flowShape = {
    event,
    objectId: isRecordEvent(event) ? objectId : null,
    toStatus: event === "obligation_status_changed" ? toStatus : null,
    conditions: conditions.map((c) => c.value),
    actions: actions.map((a) => a.value),
  };
  const sentence = describeFlow(
    flowShape,
    object ? { label: object.label, fields: recordFields(object) } : undefined,
  );

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const body = { name: name.trim(), enabled, ...flowShape };
      if (flowId) await apiFetch(`/api/v1/flows/${flowId}`, { method: "PATCH", body });
      else {
        const f = await apiFetch<Flow>("/api/v1/flows", { method: "POST", body });
        router.replace(`/quote-to-cash/admin/workflows/${f.id}`);
      }
      push({ message: "Workflow saved" });
      const r = await apiFetch<{ log: RunEntry[] }>("/api/v1/flows");
      setLog(r.log);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!flowId) return;
    setBusy(true);
    try {
      await apiFetch(`/api/v1/flows/${flowId}`, { method: "DELETE" });
      router.push("/quote-to-cash/admin/workflows");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete");
      setBusy(false);
    }
  }

  if (!loaded)
    return error ? (
      <p role="alert" className="text-danger">
        {error}
      </p>
    ) : (
      <p role="status" className="text-muted-foreground">
        Loading…
      </p>
    );

  const needsObject = isRecordEvent(event) && !object;
  const canSave = name.trim() && actions.length > 0 && !needsObject && !busy;
  const mine = log.filter((r) => r.flowId === flowId).slice(0, 5);

  const zoneProps = (zone: "trigger" | "conditions" | "actions") => ({
    onDragOver: (e: React.DragEvent) => {
      if (!dragBlock) return;
      e.preventDefault();
      setOver(zone);
    },
    onDragLeave: () => setOver((z) => (z === zone ? null : z)),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      if (dragBlock) applyBlock(dragBlock, zone);
      setDragBlock(null);
      setOver(null);
    },
  });
  const zoneCls = (zone: "trigger" | "conditions" | "actions") =>
    cn(
      "rounded-2xl border-2 border-dashed p-3 transition-colors",
      over === zone ? "border-primary bg-muted" : "border-border",
    );

  const paletteBtn = (label: string, block: Block, disabled = false) => (
    <button
      key={label}
      type="button"
      draggable={!disabled}
      disabled={disabled}
      data-testid={`block-${block.kind}${"event" in block ? `-${block.event}` : "type" in block ? `-${block.type}` : ""}`}
      onDragStart={(e) => {
        setDragBlock(block);
        e.dataTransfer.effectAllowed = "copy";
        e.dataTransfer.setData("text/plain", label);
      }}
      onDragEnd={() => {
        setDragBlock(null);
        setOver(null);
      }}
      onClick={() =>
        applyBlock(
          block,
          block.kind === "trigger"
            ? "trigger"
            : block.kind === "condition"
              ? "conditions"
              : "actions",
        )
      }
      className="flex w-full cursor-grab items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-left text-sm hover:bg-muted active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-40"
    >
      <Plus aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      {label}
    </button>
  );

  return (
    <>
      <Breadcrumbs
        items={[
          { label: "Quote-to-Cash" },
          { label: "Admin", href: "/quote-to-cash/admin" },
          { label: "Workflows", href: "/quote-to-cash/admin/workflows" },
          { label: name.trim() || "New workflow" },
        ]}
      />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-64 flex-1">
          <label htmlFor="wf-name" className="text-sm font-medium">
            Workflow name
          </label>
          <Input
            id="wf-name"
            className="mt-1 max-w-md"
            value={name}
            maxLength={80}
            placeholder="For example, Review every won visit"
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            Active
          </label>
          {flowId ? (
            <Button variant="outline" onClick={() => void remove()} disabled={busy}>
              <Trash2 aria-hidden className="size-4" /> Delete
            </Button>
          ) : null}
          <Button onClick={() => void save()} disabled={!canSave} data-testid="save-workflow">
            {busy ? "Saving…" : "Save workflow"}
          </Button>
        </div>
      </div>
      <p className="mt-3 rounded-lg bg-muted px-3 py-2 text-sm" data-testid="workflow-sentence">
        {sentence}
      </p>
      {error ? (
        <p role="alert" className="mt-3 text-sm text-danger">
          {error}
        </p>
      ) : null}

      <div className="mt-6 grid gap-6 lg:grid-cols-[14rem_minmax(0,1fr)] xl:grid-cols-[14rem_minmax(0,1fr)_20rem]">
        <aside aria-label="Blocks" className="grid content-start gap-4 text-sm">
          <p className="text-xs text-muted-foreground">
            Drag a block onto the canvas, or press it to add it.
          </p>
          <section aria-labelledby="pal-trig">
            <h2
              id="pal-trig"
              className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground"
            >
              Triggers
            </h2>
            <div className="grid gap-1.5">
              {ALL_EVENTS.map((e) =>
                paletteBtn(
                  EVENT_LABEL[e],
                  { kind: "trigger", event: e },
                  isRecordEvent(e) && objects.length === 0,
                ),
              )}
              {objects.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  Record triggers appear once you create a custom object.
                </p>
              ) : null}
            </div>
          </section>
          <section aria-labelledby="pal-cond">
            <h2
              id="pal-cond"
              className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground"
            >
              Conditions
            </h2>
            {paletteBtn("Only if…", { kind: "condition" })}
          </section>
          <section aria-labelledby="pal-act">
            <h2
              id="pal-act"
              className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground"
            >
              Actions
            </h2>
            <div className="grid gap-1.5">
              {ACTION_ORDER.map((t) =>
                paletteBtn(ACTION_LABEL[t], { kind: "action", type: t }, !available.includes(t)),
              )}
            </div>
          </section>
        </aside>

        <div className="grid content-start gap-2" data-testid="canvas">
          <section aria-label="Trigger" className={zoneCls("trigger")} {...zoneProps("trigger")}>
            <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <Zap aria-hidden className="size-3.5" /> When this happens
            </p>
            <div
              className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-3"
              data-testid="trigger-node"
            >
              <Select
                aria-label="Trigger"
                className="h-9 w-auto min-w-0 text-sm"
                value={event}
                onChange={(e) => setTrigger(e.target.value as FlowEvent)}
              >
                {ALL_EVENTS.filter((e) => !isRecordEvent(e) || objects.length > 0).map((e) => (
                  <option key={e} value={e}>
                    {EVENT_LABEL[e]}
                  </option>
                ))}
              </Select>
              {isRecordEvent(event) ? (
                <Select
                  aria-label="Object"
                  className="h-9 w-auto min-w-0 text-sm"
                  value={objectId ?? ""}
                  onChange={(e) => {
                    setObjectId(e.target.value || null);
                    setConditions([]);
                    setFacts({});
                    setActions((cur) => cur.filter((a) => a.value.type !== "set_field"));
                  }}
                >
                  <option value="">Choose an object…</option>
                  {objects.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </Select>
              ) : null}
              {event === "obligation_status_changed" ? (
                <Select
                  aria-label="Changes to"
                  className="h-9 w-auto min-w-0 text-sm"
                  value={toStatus ?? ""}
                  onChange={(e) => setToStatus((e.target.value || null) as Flow["toStatus"])}
                >
                  <option value="">Any status</option>
                  {OBLIGATION_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      Changes to {STATUS_LABEL[s]}
                    </option>
                  ))}
                </Select>
              ) : null}
            </div>
          </section>

          <Connector />

          <section
            aria-label="Conditions"
            className={zoneCls("conditions")}
            {...zoneProps("conditions")}
          >
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Only if all of these are true
            </p>
            {conditions.length === 0 ? (
              <p className="text-sm text-muted-foreground" data-testid="no-conditions">
                No conditions: it runs every time. Drop a condition block here to narrow it.
              </p>
            ) : (
              <SortableList
                label="Conditions"
                testId="condition-list"
                items={conditions}
                getKey={(c) => c.key}
                getLabel={(c) => fields.find((f) => f.id === c.value.field)?.label ?? "condition"}
                onReorder={setConditions}
              >
                {(c) => (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <ConditionEditor
                      c={c.value}
                      fields={fields}
                      onChange={(v) =>
                        setConditions((cur) =>
                          cur.map((x) => (x.key === c.key ? { ...x, value: v } : x)),
                        )
                      }
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label="Remove condition"
                      onClick={() => setConditions((cur) => cur.filter((x) => x.key !== c.key))}
                    >
                      <Trash2 aria-hidden className="size-4" />
                    </Button>
                  </div>
                )}
              </SortableList>
            )}
          </section>

          <Connector />

          <section aria-label="Actions" className={zoneCls("actions")} {...zoneProps("actions")}>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Then do these, in order
            </p>
            {actions.length === 0 ? (
              <p className="text-sm text-muted-foreground" data-testid="no-actions">
                Drop an action block here. A workflow needs at least one.
              </p>
            ) : (
              <SortableList
                label="Actions"
                testId="action-list"
                items={actions}
                getKey={(a) => a.key}
                getLabel={(a) => ACTION_LABEL[a.value.type]}
                onReorder={setActions}
              >
                {(a) => (
                  <div className="grid gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-medium">{ACTION_LABEL[a.value.type]}</p>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Remove ${ACTION_LABEL[a.value.type]}`}
                        onClick={() => setActions((cur) => cur.filter((x) => x.key !== a.key))}
                      >
                        <Trash2 aria-hidden className="size-4" />
                      </Button>
                    </div>
                    <ActionEditor
                      a={a.value}
                      object={object}
                      onChange={(v) =>
                        setActions((cur) =>
                          cur.map((x) => (x.key === a.key ? { ...x, value: v } : x)),
                        )
                      }
                    />
                  </div>
                )}
              </SortableList>
            )}
          </section>
        </div>

        <aside aria-label="Test" className="grid content-start gap-4 lg:col-span-2 xl:col-span-1">
          <section
            aria-labelledby="sim-h"
            className="rounded-2xl border border-border bg-card p-4"
            data-testid="simulator"
          >
            <h2 id="sim-h" className="flex items-center gap-2 text-base font-semibold">
              <Play aria-hidden className="size-4" /> Try it with sample values
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Nothing is saved or run. Set the values the event would carry and see what would
              happen.
            </p>
            <div className="mt-3 grid gap-2">
              {fields.map((f) => (
                <label key={f.id} className="grid gap-1 text-xs text-muted-foreground">
                  {f.label}
                  {f.options ? (
                    <Select
                      className="h-8 text-sm text-foreground"
                      value={String(facts[f.id] ?? "")}
                      onChange={(e) => setFacts({ ...facts, [f.id]: e.target.value || null })}
                    >
                      <option value="">Not set</option>
                      {f.options.map(([v, l]) => (
                        <option key={v} value={v}>
                          {l}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <Input
                      className="h-8 text-sm text-foreground"
                      type={f.numeric ? "number" : "text"}
                      value={String(facts[f.id] ?? "")}
                      onChange={(e) =>
                        setFacts({
                          ...facts,
                          [f.id]:
                            e.target.value === ""
                              ? null
                              : f.numeric
                                ? Number(e.target.value)
                                : e.target.value,
                        })
                      }
                    />
                  )}
                </label>
              ))}
              {fields.length === 0 ? (
                <p className="text-xs text-muted-foreground">This trigger has nothing to test.</p>
              ) : null}
            </div>
            <div
              className="mt-4 border-t border-border pt-3"
              aria-live="polite"
              data-testid="sim-result"
            >
              <ul className="grid gap-1 text-sm">
                {conditions.map((c) => {
                  const ok = matches(c.value, facts);
                  const f = fields.find((x) => x.id === c.value.field);
                  return (
                    <li key={c.key} className="flex items-start gap-1.5">
                      {ok ? (
                        <CheckCircle2
                          aria-label="passes"
                          className="mt-0.5 size-4 shrink-0 text-success"
                        />
                      ) : (
                        <XCircle
                          aria-label="fails"
                          className="mt-0.5 size-4 shrink-0 text-danger"
                        />
                      )}
                      <span>
                        {f?.label ?? c.value.field} {OP_LABEL[c.value.op]} {c.value.value || "…"}
                      </span>
                    </li>
                  );
                })}
              </ul>
              {allMatch(flowShape.conditions, facts) ? (
                <div className="mt-2">
                  <p
                    className="flex items-center gap-1.5 text-sm font-semibold text-success"
                    data-testid="sim-verdict"
                  >
                    <CheckCircle2 aria-hidden className="size-4" /> Would run
                  </p>
                  <ol className="mt-1 list-decimal pl-5 text-sm">
                    {actions.map((a) => (
                      <li key={a.key}>{describeAction(a.value)}</li>
                    ))}
                  </ol>
                </div>
              ) : (
                <p
                  className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-muted-foreground"
                  data-testid="sim-verdict"
                >
                  <CircleSlash aria-hidden className="size-4" /> Would not run
                </p>
              )}
            </div>
          </section>

          {flowId ? (
            <section
              aria-labelledby="runs-h"
              className="rounded-2xl border border-border bg-card p-4"
            >
              <h2 id="runs-h" className="text-base font-semibold">
                Recent runs
              </h2>
              {mine.length === 0 ? (
                <p className="mt-1 text-xs text-muted-foreground">No runs yet.</p>
              ) : (
                <ul className="mt-2 grid gap-2 text-sm" data-testid="runs">
                  {mine.map((r) => (
                    <li key={r.id}>
                      <p className="font-medium">{r.subject}</p>
                      <p className="text-xs text-muted-foreground">{r.results.join(" · ")}</p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : null}
        </aside>
      </div>
    </>
  );
}

function Connector() {
  return (
    <div aria-hidden className="flex justify-center text-muted-foreground">
      <ArrowDown className="size-5" />
    </div>
  );
}
