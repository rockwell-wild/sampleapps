"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { ApiClientError, apiFetch, apiFetchAll } from "@/lib/api/client";
import type { Account } from "@/lib/accounts/schema";
import type { FieldValue, ObjectDef, ObjectRecord } from "@/lib/objects/types";

/** Create or edit a record: one control per field, chosen by the field's type, with server errors beside the field. */
export function RecordForm({
  def,
  record,
  onSaved,
  onCancel,
}: {
  def: ObjectDef;
  record?: ObjectRecord;
  onSaved: (r: ObjectRecord) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(record?.name ?? "");
  const [values, setValues] = useState<Record<string, FieldValue>>(() => ({ ...record?.values }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const needsAccounts = def.fields.some((f) => f.type === "lookup");

  useEffect(() => {
    if (!needsAccounts) return;
    let off = false;
    apiFetchAll<Account>("/api/v1/accounts")
      .then((r) => !off && setAccounts(r.data))
      .catch(() => undefined);
    return () => {
      off = true;
    };
  }, [needsAccounts]);

  const set = (id: string, v: FieldValue) => setValues((cur) => ({ ...cur, [id]: v }));

  async function submit() {
    setBusy(true);
    setErrors({});
    setFormError(null);
    try {
      const saved = record
        ? await apiFetch<ObjectRecord>(`/api/v1/records/${record.id}`, {
            method: "PATCH",
            body: { name, values },
          })
        : await apiFetch<ObjectRecord>(`/api/v1/objects/${def.id}/records`, {
            method: "POST",
            body: { name, values },
          });
      onSaved(saved);
    } catch (e) {
      const details =
        e instanceof ApiClientError
          ? (e.body?.error.details as { errors?: Record<string, string> } | undefined)
          : undefined;
      if (details?.errors) setErrors(details.errors);
      else setFormError(e instanceof Error ? e.message : "Could not save");
      setBusy(false);
    }
  }

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Field id="rec-name" label={`${def.label} name`} error={errors.name}>
        {(a) => (
          <Input {...a} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        )}
      </Field>
      {def.fields.map((f) => {
        const id = `rec-${f.id}`;
        const v = values[f.id];
        const label = f.required ? `${f.label} (required)` : f.label;
        if (f.type === "checkbox")
          return (
            <label key={f.id} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={v === true}
                onChange={(e) => set(f.id, e.target.checked)}
              />
              {f.label}
            </label>
          );
        return (
          <Field key={f.id} id={id} label={label} error={errors[f.id]}>
            {(a) =>
              f.type === "longtext" ? (
                <textarea
                  {...a}
                  rows={3}
                  value={typeof v === "string" ? v : ""}
                  maxLength={2000}
                  onChange={(e) => set(f.id, e.target.value)}
                  className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm aria-[invalid=true]:border-[var(--danger)]"
                />
              ) : f.type === "picklist" ? (
                <Select
                  {...a}
                  value={typeof v === "string" ? v : ""}
                  onChange={(e) => set(f.id, e.target.value || null)}
                >
                  <option value="">Choose…</option>
                  {f.options?.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </Select>
              ) : f.type === "lookup" ? (
                <Select
                  {...a}
                  value={typeof v === "string" ? v : ""}
                  onChange={(e) => set(f.id, e.target.value || null)}
                >
                  <option value="">None</option>
                  {accounts.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </Select>
              ) : (
                <Input
                  {...a}
                  type={
                    f.type === "number" || f.type === "currency"
                      ? "number"
                      : f.type === "date"
                        ? "date"
                        : f.type === "email"
                          ? "email"
                          : f.type === "url"
                            ? "url"
                            : "text"
                  }
                  step={f.type === "currency" ? "0.01" : f.type === "number" ? "any" : undefined}
                  value={v === null || v === undefined ? "" : String(v)}
                  maxLength={f.type === "text" ? 200 : undefined}
                  onChange={(e) =>
                    set(
                      f.id,
                      e.target.value === ""
                        ? null
                        : f.type === "number" || f.type === "currency"
                          ? Number(e.target.value)
                          : e.target.value,
                    )
                  }
                />
              )
            }
          </Field>
        );
      })}
      {formError ? (
        <p role="alert" className="text-sm text-danger">
          {formError}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy || !name.trim()} data-testid="save-record">
          {busy ? "Saving…" : record ? "Save changes" : `Create ${def.label.toLowerCase()}`}
        </Button>
      </div>
    </form>
  );
}
