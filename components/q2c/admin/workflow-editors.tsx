"use client";

import { Input, Select } from "@/components/ui/field";
import {
  OPS,
  OP_LABEL,
  type Condition,
  type FieldDef,
  type FlowAction,
  type Op,
} from "@/lib/obligations/flows";
import {
  OBLIGATION_STATUSES,
  OBLIGATION_TYPES,
  OWNERS,
  PRIORITIES,
  STATUS_LABEL,
  TYPE_LABEL,
} from "@/lib/obligations/types";
import type { ObjectDef } from "@/lib/objects/types";

const Opts = ({ values }: { values: ReadonlyArray<readonly [string, string]> }) => (
  <>
    {values.map(([v, l]) => (
      <option key={v} value={v}>
        {l}
      </option>
    ))}
  </>
);

const small = "h-9 w-auto min-w-0 text-sm";

/** One condition: a field, an operator and a value. A field with a fixed list gets a dropdown. */
export function ConditionEditor({
  c,
  fields,
  onChange,
}: {
  c: Condition;
  fields: FieldDef[];
  onChange: (c: Condition) => void;
}) {
  const def = fields.find((f) => f.id === c.field);
  const ops: readonly Op[] = def?.numeric
    ? OPS.filter((o) => o !== "contains")
    : OPS.filter((o) => ["eq", "neq", "contains"].includes(o));
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        aria-label="Field"
        className={small}
        value={c.field}
        onChange={(e) => {
          const next = fields.find((f) => f.id === e.target.value);
          onChange({ field: e.target.value, op: "eq", value: next?.options?.[0]?.[0] ?? "" });
        }}
      >
        <Opts values={fields.map((f) => [f.id, f.label] as const)} />
      </Select>
      <Select
        aria-label="Operator"
        className={small}
        value={c.op}
        onChange={(e) => onChange({ ...c, op: e.target.value as Op })}
      >
        <Opts values={ops.map((o) => [o, OP_LABEL[o]] as const)} />
      </Select>
      {def?.options ? (
        <Select
          aria-label="Value"
          className={small}
          value={c.value}
          onChange={(e) => onChange({ ...c, value: e.target.value })}
        >
          <Opts values={def.options} />
        </Select>
      ) : (
        <Input
          aria-label="Value"
          className={`${small} w-36`}
          type={def?.numeric ? "number" : "text"}
          value={c.value}
          maxLength={80}
          onChange={(e) => onChange({ ...c, value: e.target.value })}
        />
      )}
    </div>
  );
}

/** One action's settings. The set_field action offers the triggering object's own fields. */
export function ActionEditor({
  a,
  object,
  onChange,
}: {
  a: FlowAction;
  object: ObjectDef | null;
  onChange: (a: FlowAction) => void;
}) {
  switch (a.type) {
    case "create_obligation":
      return (
        <div className="grid gap-2">
          <Input
            aria-label="Obligation title"
            placeholder="Title, for example Hold kickoff for {contract}"
            value={a.title}
            maxLength={140}
            onChange={(e) => onChange({ ...a, title: e.target.value })}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label="Obligation type"
              className={small}
              value={a.obType}
              onChange={(e) => onChange({ ...a, obType: e.target.value as typeof a.obType })}
            >
              <Opts values={OBLIGATION_TYPES.map((t) => [t, TYPE_LABEL[t]] as const)} />
            </Select>
            <Select
              aria-label="Owner"
              className={small}
              value={a.owner}
              onChange={(e) => onChange({ ...a, owner: e.target.value as typeof a.owner })}
            >
              <Opts values={OWNERS.map((o) => [o, o] as const)} />
            </Select>
            <Select
              aria-label="Priority"
              className={small}
              value={a.priority}
              onChange={(e) => onChange({ ...a, priority: e.target.value as typeof a.priority })}
            >
              <Opts values={PRIORITIES.map((p) => [p, p] as const)} />
            </Select>
            <label className="flex items-center gap-1 text-xs text-muted-foreground">
              Due in
              <Input
                aria-label="Due in days"
                className="h-9 w-20 text-sm"
                type="number"
                value={a.dueOffsetDays}
                onChange={(e) => onChange({ ...a, dueOffsetDays: Number(e.target.value) })}
              />
              days from
              <Select
                aria-label="Due from"
                className={small}
                value={a.dueFrom}
                onChange={(e) => onChange({ ...a, dueFrom: e.target.value as typeof a.dueFrom })}
              >
                <Opts
                  values={[
                    ["today", "today"],
                    ["term_end", "the term end"],
                  ]}
                />
              </Select>
            </label>
          </div>
        </div>
      );
    case "set_owner":
      return (
        <Select
          aria-label="New owner"
          className={small}
          value={a.owner}
          onChange={(e) => onChange({ ...a, owner: e.target.value as typeof a.owner })}
        >
          <Opts values={OWNERS.map((o) => [o, o] as const)} />
        </Select>
      );
    case "set_priority":
      return (
        <Select
          aria-label="New priority"
          className={small}
          value={a.priority}
          onChange={(e) => onChange({ ...a, priority: e.target.value as typeof a.priority })}
        >
          <Opts values={PRIORITIES.map((p) => [p, p] as const)} />
        </Select>
      );
    case "set_status":
      return (
        <Select
          aria-label="New status"
          className={small}
          value={a.status}
          onChange={(e) => onChange({ ...a, status: e.target.value as typeof a.status })}
        >
          <Opts values={OBLIGATION_STATUSES.map((s) => [s, STATUS_LABEL[s]] as const)} />
        </Select>
      );
    case "create_task":
      return (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            aria-label="Task title"
            className="h-9 min-w-48 flex-1 text-sm"
            placeholder="Title, for example Follow up {record}"
            value={a.title}
            maxLength={120}
            onChange={(e) => onChange({ ...a, title: e.target.value })}
          />
          <label className="flex items-center gap-1 text-xs text-muted-foreground">
            Due in
            <Input
              aria-label="Task due in days"
              className="h-9 w-20 text-sm"
              type="number"
              value={a.dueOffsetDays}
              onChange={(e) => onChange({ ...a, dueOffsetDays: Number(e.target.value) })}
            />
            days
          </label>
        </div>
      );
    case "webhook":
      return (
        <Input
          aria-label="Webhook URL"
          className="h-9 text-sm"
          placeholder="https://… (empty sends to the demo inbox)"
          value={a.url ?? ""}
          maxLength={300}
          onChange={(e) =>
            onChange({ ...a, url: e.target.value.trim() === "" ? null : e.target.value })
          }
        />
      );
    case "set_field": {
      const key = a.field.replace(/^record\./, "");
      const f = object?.fields.find((x) => x.id === key);
      return (
        <div className="flex flex-wrap items-center gap-2">
          <Select
            aria-label="Field to set"
            className={small}
            value={key}
            onChange={(e) => {
              const next = object?.fields.find((x) => x.id === e.target.value);
              onChange({
                ...a,
                field: e.target.value,
                value:
                  next?.type === "picklist"
                    ? (next.options?.[0] ?? "")
                    : next?.type === "checkbox"
                      ? "true"
                      : "",
              });
            }}
          >
            <option value="">Choose a field…</option>
            <Opts values={(object?.fields ?? []).map((x) => [x.id, x.label] as const)} />
          </Select>
          <span className="text-sm text-muted-foreground">to</span>
          {f?.type === "picklist" ? (
            <Select
              aria-label="Value to set"
              className={small}
              value={a.value}
              onChange={(e) => onChange({ ...a, value: e.target.value })}
            >
              <Opts values={(f.options ?? []).map((o) => [o, o] as const)} />
            </Select>
          ) : f?.type === "checkbox" ? (
            <Select
              aria-label="Value to set"
              className={small}
              value={a.value}
              onChange={(e) => onChange({ ...a, value: e.target.value })}
            >
              <Opts
                values={[
                  ["true", "Yes"],
                  ["false", "No"],
                ]}
              />
            </Select>
          ) : (
            <Input
              aria-label="Value to set"
              className="h-9 w-48 text-sm"
              placeholder="Value, or {record}"
              value={a.value}
              maxLength={200}
              onChange={(e) => onChange({ ...a, value: e.target.value })}
            />
          )}
        </div>
      );
    }
  }
}
