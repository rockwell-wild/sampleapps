"use client";

import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import {
  BUCKETS,
  NO_VALUE_OPS,
  OPS_BY_KIND,
  type Bucket,
  type FieldMeta,
  type Filter,
  type GroupSpec,
  type Op,
} from "@/lib/reports/types";
import { groupable, opLabel, type Source } from "./report-draft";

export function GroupPicker({
  id,
  label,
  fields,
  value,
  onChange,
  optional,
}: {
  id: string;
  label: string;
  fields: FieldMeta[];
  value: GroupSpec | null;
  onChange: (g: GroupSpec | null) => void;
  optional?: boolean;
}) {
  const kind = fields.find((f) => f.id === value?.field)?.kind;
  return (
    <div className="grid grid-cols-[1fr_auto] gap-2">
      <Field id={id} label={label}>
        {(p) => (
          <Select
            {...p}
            value={value?.field ?? ""}
            onChange={(e) => {
              const f = fields.find((x) => x.id === e.target.value);
              onChange(f ? { field: f.id, bucket: f.kind === "date" ? "month" : undefined } : null);
            }}
          >
            {optional ? <option value="">(none)</option> : <option value="">Choose a field</option>}
            {fields.filter(groupable).map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {kind === "date" && value ? (
        <Field id={`${id}-bucket`} label="By">
          {(p) => (
            <Select
              {...p}
              value={value.bucket ?? "month"}
              onChange={(e) => onChange({ ...value, bucket: e.target.value as Bucket })}
            >
              {Object.entries(BUCKETS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          )}
        </Field>
      ) : null}
    </div>
  );
}

export function FilterRow({
  i,
  f,
  src,
  onChange,
  onRemove,
}: {
  i: number;
  f: Filter;
  src: Source;
  onChange: (f: Filter) => void;
  onRemove: () => void;
}) {
  const fld = src.fields.find((x) => x.id === f.field) ?? src.fields[0]!;
  const ops = OPS_BY_KIND[fld.kind];
  const choices = src.options[fld.id];
  const n = i + 1;
  const bare = NO_VALUE_OPS.includes(f.op);
  const input = (value: string, set: (v: string) => void, label: string) =>
    choices && (f.op === "eq" || f.op === "neq") ? (
      <Select aria-label={label} value={value} onChange={(e) => set(e.target.value)}>
        <option value="">Choose…</option>
        {choices.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </Select>
    ) : (
      <Input
        aria-label={label}
        value={value}
        type={fld.kind === "date" ? "date" : fld.kind === "text" ? "text" : "number"}
        step="any"
        maxLength={100}
        onChange={(e) => set(e.target.value)}
      />
    );
  return (
    <li className="grid gap-2 rounded-xl border border-border p-2">
      <div className="grid grid-cols-[1fr_auto] gap-2">
        <Select
          aria-label={`Filter ${n} field`}
          value={fld.id}
          onChange={(e) => {
            const nf = src.fields.find((x) => x.id === e.target.value)!;
            onChange({ field: nf.id, op: OPS_BY_KIND[nf.kind][0]!, value: "" });
          }}
        >
          {src.fields.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
        </Select>
        <Button
          variant="ghost"
          size="sm"
          className="px-2"
          aria-label={`Remove filter ${n}`}
          onClick={onRemove}
        >
          <X aria-hidden className="size-4" />
        </Button>
      </div>
      <Select
        aria-label={`Filter ${n} operator`}
        value={f.op}
        onChange={(e) => onChange({ ...f, op: e.target.value as Op, value2: undefined })}
      >
        {ops.map((o) => (
          <option key={o} value={o}>
            {opLabel(o, fld.kind)}
          </option>
        ))}
      </Select>
      {bare ? null : input(f.value, (v) => onChange({ ...f, value: v }), `Filter ${n} value`)}
      {f.op === "between"
        ? input(f.value2 ?? "", (v) => onChange({ ...f, value2: v }), `Filter ${n} upper value`)
        : null}
      {fld.kind === "money" || fld.kind === "percent" ? (
        <p className="text-xs text-muted-foreground">
          {fld.kind === "money" ? "In US dollars." : "In percent."}
        </p>
      ) : null}
    </li>
  );
}

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-3 border-b border-border pb-4 last:border-b-0">
      <h2 className="text-sm font-semibold">{title}</h2>
      {children}
    </section>
  );
}
