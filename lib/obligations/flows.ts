import {
  OBLIGATION_STATUSES,
  OBLIGATION_TYPES,
  OWNERS,
  PRIORITIES,
  STATUS_LABEL,
  TYPE_LABEL,
  type ObligationStatus,
  type ObligationType,
  type Owner,
  type Priority,
} from "@/lib/obligations/types";

/** Routing flows: "when this happens, and these conditions hold, do that". Pure data and pure functions. */

export const EVENTS = [
  "contract_signed",
  "obligation_created",
  "obligation_status_changed",
  "obligation_due_soon",
  "obligation_overdue",
] as const;
/** Events on custom object records. The flow names the object in `objectId`. */
export const RECORD_EVENTS = ["record_created", "record_updated"] as const;
export const ALL_EVENTS = [...EVENTS, ...RECORD_EVENTS] as const;
export type FlowEvent = (typeof ALL_EVENTS)[number];
export type RecordEvent = (typeof RECORD_EVENTS)[number];

export const EVENT_LABEL: Record<FlowEvent, string> = {
  contract_signed: "A contract is signed",
  obligation_created: "An obligation is created",
  obligation_status_changed: "An obligation changes status",
  obligation_due_soon: "An obligation is due within 7 days",
  obligation_overdue: "An obligation becomes overdue",
  record_created: "A record is created",
  record_updated: "A record is updated",
};

export const isObligationEvent = (e: FlowEvent) => e.startsWith("obligation_");
export const isRecordEvent = (e: FlowEvent): e is RecordEvent =>
  (RECORD_EVENTS as readonly string[]).includes(e);

export const OPS = ["eq", "neq", "gt", "gte", "lt", "lte", "contains"] as const;
export type Op = (typeof OPS)[number];
export const OP_LABEL: Record<Op, string> = {
  eq: "is",
  neq: "is not",
  gt: "is more than",
  gte: "is at least",
  lt: "is less than",
  lte: "is at most",
  contains: "contains",
};

export interface FieldDef {
  id: string;
  label: string;
  numeric?: boolean;
  /** Allowed values (value, label), when the field is a fixed list. */
  options?: Array<[string, string]>;
}

const opt = <T extends string>(
  vs: readonly T[],
  label: (v: T) => string,
): Array<[string, string]> => vs.map((v) => [v, label(v)]);

const OBLIGATION_FIELDS: FieldDef[] = [
  { id: "obligation.type", label: "Type", options: opt(OBLIGATION_TYPES, (v) => TYPE_LABEL[v]) },
  { id: "obligation.priority", label: "Priority", options: opt(PRIORITIES, (v) => v) },
  { id: "obligation.owner", label: "Owner", options: opt(OWNERS, (v) => v) },
  {
    id: "obligation.status",
    label: "Status",
    options: opt(OBLIGATION_STATUSES, (v) => STATUS_LABEL[v]),
  },
  {
    id: "obligation.source",
    label: "Source",
    options: opt(["manual", "contract", "flow"], (v) => v),
  },
  { id: "obligation.daysToDue", label: "Days until due", numeric: true },
  {
    id: "obligation.linkKind",
    label: "Linked to",
    options: opt(["account", "order", "contract", "asset", "amendment", "none"], (v) => v),
  },
];

const CONTRACT_FIELDS: FieldDef[] = [
  {
    id: "contract.kind",
    label: "Contract kind",
    options: [
      ["master", "Master"],
      ["amendment", "Amendment"],
    ],
  },
  { id: "contract.termMonths", label: "Term in months", numeric: true },
  { id: "account.country", label: "Customer country" },
  { id: "order.currency", label: "Currency" },
];

/**
 * What a flow can test for an event. A record event tests the custom object's own fields, which the
 * caller passes in (see `recordFields`).
 */
export const fieldsFor = (e: FlowEvent, recordFieldDefs: FieldDef[] = []): FieldDef[] =>
  isObligationEvent(e) ? OBLIGATION_FIELDS : isRecordEvent(e) ? recordFieldDefs : CONTRACT_FIELDS;

/** A custom object's fields as flow fields: "record.name" plus "record.<field id>". */
export function recordFields(def: {
  fields: Array<{ id: string; label: string; type: string; options?: string[] }>;
}): FieldDef[] {
  return [
    { id: "record.name", label: "Name" },
    ...def.fields.map<FieldDef>((f) => ({
      id: `record.${f.id}`,
      label: f.label,
      numeric: f.type === "number" || f.type === "currency",
      ...(f.type === "picklist"
        ? { options: (f.options ?? []).map((o) => [o, o] as [string, string]) }
        : f.type === "checkbox"
          ? {
              options: [
                ["true", "Yes"],
                ["false", "No"],
              ] as Array<[string, string]>,
            }
          : {}),
    })),
  ];
}

export interface Condition {
  field: string;
  op: Op;
  value: string;
}

export type Facts = Record<string, string | number | null>;

export function matches(c: Condition, facts: Facts): boolean {
  const actual = facts[c.field];
  if (actual === undefined || actual === null) return c.op === "neq";
  if (c.op === "contains") return String(actual).toLowerCase().includes(c.value.toLowerCase());
  if (c.op === "eq" || c.op === "neq") {
    const same = String(actual).toLowerCase() === c.value.trim().toLowerCase();
    return c.op === "eq" ? same : !same;
  }
  const a = Number(actual);
  const b = Number(c.value);
  if (Number.isNaN(a) || Number.isNaN(b)) return false;
  return c.op === "gt" ? a > b : c.op === "gte" ? a >= b : c.op === "lt" ? a < b : a <= b;
}

/** Every condition must hold (AND). No conditions means the flow always applies. */
export const allMatch = (conds: Condition[], facts: Facts) => conds.every((c) => matches(c, facts));

export type FlowAction =
  | {
      type: "create_obligation";
      title: string;
      obType: ObligationType;
      owner: Owner;
      priority: Priority;
      /** Days after the anchor; negative is before. */
      dueOffsetDays: number;
      dueFrom: "today" | "term_end";
    }
  | { type: "set_owner"; owner: Owner }
  | { type: "set_priority"; priority: Priority }
  | { type: "set_status"; status: ObligationStatus }
  | { type: "create_task"; title: string; dueOffsetDays: number }
  /** Change one field on the record that triggered the flow (record events only). */
  | { type: "set_field"; field: string; value: string }
  /** POST the event as signed JSON. A null url means the built-in demo inbox. */
  | { type: "webhook"; url: string | null };

export const ACTION_LABEL: Record<FlowAction["type"], string> = {
  create_obligation: "Create an obligation",
  set_owner: "Reassign the obligation",
  set_priority: "Change its priority",
  set_status: "Change its status",
  create_task: "Create a task",
  webhook: "Send a webhook",
  set_field: "Set a field on the record",
};

/** Actions that change the obligation that triggered the flow, so they need an obligation event. */
export const needsObligation = (a: FlowAction) =>
  a.type === "set_owner" || a.type === "set_priority" || a.type === "set_status";

/** A new action of a type, with sensible starting values. Shared by every editor. */
export const newFlowAction = (type: FlowAction["type"]): FlowAction => {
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
    case "set_field":
      return { type, field: "", value: "" };
  }
};

/** Actions that change the record that triggered the flow. */
export const needsRecord = (a: FlowAction) => a.type === "set_field";

export interface Flow {
  id: string;
  name: string;
  enabled: boolean;
  event: FlowEvent;
  /** The custom object a record event belongs to. Null for every other event. */
  objectId?: string | null;
  /** For "changes status": only when it changes to this one. */
  toStatus: ObligationStatus | null;
  conditions: Condition[];
  actions: FlowAction[];
  createdAt: string;
  updatedAt: string;
}

export const MAX_FLOWS = 20;
export const MAX_DEPTH = 3;
export const MAX_FIRINGS_PER_EVENT = 25;

const days = (n: number, from: "today" | "term_end") =>
  `${Math.abs(n)} day${Math.abs(n) === 1 ? "" : "s"} ${n < 0 ? "before" : "after"} ${from === "today" ? "today" : "the term end"}`;

export function describeCondition(c: Condition, event: FlowEvent, extra?: FieldDef[]): string {
  const f = fieldsFor(event, extra).find((x) => x.id === c.field);
  const v = f?.options?.find(([k]) => k === c.value)?.[1] ?? c.value;
  return `${(f?.label ?? c.field).toLowerCase()} ${OP_LABEL[c.op]} ${v}`;
}

export function describeAction(a: FlowAction): string {
  switch (a.type) {
    case "create_obligation":
      return `create "${a.title}" (${TYPE_LABEL[a.obType]}, ${a.owner}, due ${a.dueOffsetDays === 0 && a.dueFrom === "today" ? "today" : days(a.dueOffsetDays, a.dueFrom)})`;
    case "set_owner":
      return `assign it to ${a.owner}`;
    case "set_priority":
      return `set priority to ${a.priority}`;
    case "set_status":
      return `set status to ${STATUS_LABEL[a.status]}`;
    case "webhook":
      return a.url
        ? `send a webhook to ${(() => {
            try {
              return new URL(a.url).hostname;
            } catch {
              return a.url;
            }
          })()}`
        : "send a webhook to the demo inbox";
    case "create_task":
      return `create the task "${a.title}" due ${days(a.dueOffsetDays, "today")}`;
    case "set_field":
      return `set ${a.field.replace(/^record\./, "")} to ${a.value}`;
  }
}

/** The flow as a sentence: "When X, if A and B, then C and D." */
export function describeFlow(
  f: Pick<Flow, "event" | "toStatus" | "conditions" | "actions">,
  record?: { label: string; fields: FieldDef[] },
): string {
  const when =
    f.event === "obligation_status_changed" && f.toStatus
      ? `an obligation changes to ${STATUS_LABEL[f.toStatus]}`
      : isRecordEvent(f.event) && record
        ? `${/^[aeiou]/i.test(record.label) ? "an" : "a"} ${record.label.toLowerCase()} is ${f.event === "record_created" ? "created" : "updated"}`
        : EVENT_LABEL[f.event].replace(/^An? /, (m) => m.toLowerCase());
  const cond = f.conditions.length
    ? `, and ${f.conditions.map((c) => describeCondition(c, f.event, record?.fields)).join(" and ")}`
    : "";
  return `When ${when}${cond}: ${f.actions.map(describeAction).join(", then ")}.`;
}

/** Fill {contract}, {account}, {obligation}, {record} and {object} in a title or value. Unknown tokens stay as written. */
export function fillTokens(text: string, tokens: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => tokens[k] ?? m);
}

export function addDaysIso(iso: string, n: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** Due date for a created obligation, or null when its anchor is unknown (no term end). */
export function resolveDue(
  a: Extract<FlowAction, { type: "create_obligation" }>,
  today: string,
  termEnd: string | null,
): string | null {
  const base = a.dueFrom === "today" ? today : termEnd;
  return base ? addDaysIso(base, a.dueOffsetDays) : null;
}

/** What a new session starts with, so the first contract signed already produces work. */
export const STARTER_FLOWS: Array<Omit<Flow, "id" | "createdAt" | "updatedAt">> = [
  {
    name: "Kick off every new customer",
    enabled: true,
    event: "contract_signed",
    toStatus: null,
    conditions: [{ field: "contract.kind", op: "eq", value: "master" }],
    actions: [
      {
        type: "create_obligation",
        title: "Hold kickoff call for {contract}",
        obType: "deliverable",
        owner: "Customer success",
        priority: "normal",
        dueOffsetDays: 14,
        dueFrom: "today",
      },
      {
        type: "create_obligation",
        title: "Invoice the first period of {contract}",
        obType: "payment",
        owner: "Finance",
        priority: "high",
        dueOffsetDays: 7,
        dueFrom: "today",
      },
    ],
  },
  {
    name: "Renewal notice on every term",
    enabled: true,
    event: "contract_signed",
    toStatus: null,
    conditions: [
      { field: "contract.kind", op: "eq", value: "master" },
      { field: "contract.termMonths", op: "gte", value: "12" },
    ],
    actions: [
      {
        type: "create_obligation",
        title: "Send renewal notice for {contract}",
        obType: "renewal",
        owner: "Account manager",
        priority: "normal",
        dueOffsetDays: -90,
        dueFrom: "term_end",
      },
    ],
  },
  {
    name: "Long terms get a business review",
    enabled: true,
    event: "contract_signed",
    toStatus: null,
    conditions: [{ field: "contract.termMonths", op: "gte", value: "24" }],
    actions: [
      {
        type: "create_obligation",
        title: "Schedule annual business review for {account}",
        obType: "reporting",
        owner: "Customer success",
        priority: "normal",
        dueOffsetDays: 180,
        dueFrom: "today",
      },
    ],
  },
  {
    name: "Confirm billing after an amendment",
    enabled: true,
    event: "contract_signed",
    toStatus: null,
    conditions: [{ field: "contract.kind", op: "eq", value: "amendment" }],
    actions: [
      {
        type: "create_obligation",
        title: "Confirm billing changes in {contract}",
        obType: "payment",
        owner: "Finance",
        priority: "normal",
        dueOffsetDays: 7,
        dueFrom: "today",
      },
    ],
  },
  {
    name: "Post overdue work to the webhook inbox",
    enabled: true,
    event: "obligation_overdue",
    toStatus: null,
    conditions: [],
    actions: [{ type: "webhook", url: null }],
  },
  {
    name: "Escalate overdue high priority work",
    enabled: true,
    event: "obligation_overdue",
    toStatus: null,
    conditions: [{ field: "obligation.priority", op: "eq", value: "high" }],
    actions: [
      { type: "set_owner", owner: "Deal desk" },
      {
        type: "create_task",
        title: "Chase overdue obligation: {obligation}",
        dueOffsetDays: 1,
      },
    ],
  },
  {
    name: "Legal reviews compliance obligations",
    enabled: true,
    event: "obligation_created",
    toStatus: null,
    conditions: [{ field: "obligation.type", op: "eq", value: "compliance" }],
    actions: [{ type: "set_owner", owner: "Legal" }],
  },
];
