"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { notifyNavChanged } from "@/components/q2c/admin/admin-nav-bus";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/field";
import { SortableList } from "@/components/ui/sortable-list";
import { apiFetch, apiFetchAll } from "@/lib/api/client";
import {
  FIELD_TYPES,
  FIELD_TYPE_LABEL,
  MAX_FIELDS,
  MAX_OPTIONS,
  fieldIdFrom,
  type FieldDef,
  type FieldType,
  type ObjectDef,
} from "@/lib/objects/types";

interface Draft {
  /** Null while adding. */
  id: string | null;
  label: string;
  type: FieldType;
  required: boolean;
  options: string;
}
const blank: Draft = { id: null, label: "", type: "text", required: false, options: "" };

/** One custom object: its fields (add, edit, reorder, remove), its API and its place in the app. */
export function ObjectDetail({ objectId }: { objectId: string }) {
  const router = useRouter();
  const [def, setDef] = useState<ObjectDef | null>(null);
  const [count, setCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      apiFetch<ObjectDef>(`/api/v1/objects/${objectId}`)
        .then((d) => {
          setDef(d);
          return apiFetchAll<unknown>(`/api/v1/objects/${d.id}/records`);
        })
        .then((r) => setCount(r.data.length))
        .catch((e: unknown) =>
          setError(e instanceof Error ? e.message : "Could not load the object"),
        ),
    [objectId],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function saveFields(fields: FieldDef[]) {
    if (!def) return false;
    setBusy(true);
    setError(null);
    try {
      setDef(
        await apiFetch<ObjectDef>(`/api/v1/objects/${def.id}`, {
          method: "PATCH",
          body: { fields },
        }),
      );
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submitDraft() {
    if (!def || !draft) return;
    const options = draft.options
      .split("\n")
      .map((o) => o.trim())
      .filter(Boolean);
    if (draft.type === "picklist" && options.length === 0) {
      setDraftError("Add at least one picklist value, one per line.");
      return;
    }
    if (options.length > MAX_OPTIONS) {
      setDraftError(`At most ${MAX_OPTIONS} values.`);
      return;
    }
    const next: FieldDef = {
      id:
        draft.id ??
        fieldIdFrom(
          draft.label,
          def.fields.map((f) => f.id),
        ),
      label: draft.label.trim(),
      type: draft.type,
      required: draft.required,
      ...(draft.type === "picklist" ? { options } : {}),
    };
    const fields = draft.id
      ? def.fields.map((f) => (f.id === draft.id ? next : f))
      : [...def.fields, next];
    if (await saveFields(fields)) {
      setDraft(null);
      setDraftError(null);
    }
  }

  async function remove() {
    if (!def) return;
    setBusy(true);
    try {
      await apiFetch(`/api/v1/objects/${def.id}`, { method: "DELETE" });
      notifyNavChanged();
      router.push("/quote-to-cash/admin/objects");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete");
      setBusy(false);
    }
  }

  if (!def)
    return error ? (
      <p role="alert" className="text-danger">
        {error}
      </p>
    ) : (
      <p role="status" className="text-muted-foreground">
        Loading…
      </p>
    );

  return (
    <>
      <Breadcrumbs
        items={[
          { label: "Quote-to-Cash" },
          { label: "Admin", href: "/quote-to-cash/admin" },
          { label: "Object Manager", href: "/quote-to-cash/admin/objects" },
          { label: def.label },
        ]}
      />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{def.label}</h1>
          {def.description ? (
            <p className="mt-1 text-sm text-muted-foreground">{def.description}</p>
          ) : null}
          <p className="mt-2 text-xs text-muted-foreground">
            API name <code className="font-mono">{def.api}</code> · {count} record
            {count === 1 ? "" : "s"} ·{" "}
            <code className="font-mono">GET /api/v1/objects/{def.api}/records</code>
          </p>
        </div>
        <div className="flex gap-2">
          <Link
            href={`/quote-to-cash/objects/${def.api}`}
            className={buttonVariants({ variant: "outline" })}
          >
            View records
          </Link>
          <Button variant="outline" onClick={() => setConfirmDelete(true)}>
            <Trash2 aria-hidden className="size-4" /> Delete object
          </Button>
        </div>
      </div>

      {error ? (
        <p role="alert" className="mt-4 text-sm text-danger">
          {error}
        </p>
      ) : null}

      <section aria-labelledby="fields-h" className="mt-8 max-w-3xl">
        <div className="flex items-center justify-between gap-3">
          <h2 id="fields-h" className="text-lg font-semibold">
            Fields
          </h2>
          <Button
            size="sm"
            onClick={() => {
              setDraft(blank);
              setDraftError(null);
            }}
            disabled={def.fields.length >= MAX_FIELDS}
            data-testid="add-field"
          >
            <Plus aria-hidden className="size-4" /> Add field
          </Button>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          Every record also has a name. Drag to reorder: this is the order of the form and the
          table.
        </p>
        {def.fields.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground" data-testid="no-fields">
            No fields yet. Add one to start capturing data.
          </p>
        ) : (
          <SortableList
            className="mt-3"
            label="Fields"
            testId="field-list"
            items={def.fields}
            getKey={(f) => f.id}
            getLabel={(f) => f.label}
            onReorder={(next) => void saveFields(next)}
          >
            {(f) => (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {f.label}
                    {f.required ? <span className="text-danger"> *</span> : null}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {FIELD_TYPE_LABEL[f.type]} · <code className="font-mono">{f.id}</code>
                    {f.options ? ` · ${f.options.join(", ")}` : ""}
                  </p>
                </div>
                <div className="flex gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Edit ${f.label}`}
                    onClick={() => {
                      setDraft({
                        id: f.id,
                        label: f.label,
                        type: f.type,
                        required: f.required,
                        options: (f.options ?? []).join("\n"),
                      });
                      setDraftError(null);
                    }}
                  >
                    <Pencil aria-hidden className="size-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Delete ${f.label}`}
                    disabled={busy}
                    onClick={() => void saveFields(def.fields.filter((x) => x.id !== f.id))}
                  >
                    <Trash2 aria-hidden className="size-4" />
                  </Button>
                </div>
              </div>
            )}
          </SortableList>
        )}
      </section>

      <Dialog
        open={draft !== null}
        onClose={() => setDraft(null)}
        title={draft?.id ? "Edit field" : "Add a field"}
      >
        {draft ? (
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void submitDraft();
            }}
          >
            <Field id="f-label" label="Label">
              {(a) => (
                <Input
                  {...a}
                  value={draft.label}
                  maxLength={40}
                  onChange={(e) => setDraft({ ...draft, label: e.target.value })}
                />
              )}
            </Field>
            <Field
              id="f-type"
              label="Type"
              hint={draft.id ? "A field's type cannot change once it exists." : undefined}
            >
              {(a) => (
                <Select
                  {...a}
                  value={draft.type}
                  disabled={draft.id !== null}
                  onChange={(e) => setDraft({ ...draft, type: e.target.value as FieldType })}
                >
                  {FIELD_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {FIELD_TYPE_LABEL[t]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            {draft.type === "picklist" ? (
              <Field id="f-options" label="Values, one per line">
                {(a) => (
                  <textarea
                    {...a}
                    rows={4}
                    value={draft.options}
                    onChange={(e) => setDraft({ ...draft, options: e.target.value })}
                    className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm"
                  />
                )}
              </Field>
            ) : null}
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={draft.required}
                onChange={(e) => setDraft({ ...draft, required: e.target.checked })}
              />
              Required
            </label>
            {draftError ? (
              <p role="alert" className="text-sm text-danger">
                {draftError}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setDraft(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy || !draft.label.trim()}>
                {draft.id ? "Save field" : "Add field"}
              </Button>
            </div>
          </form>
        ) : null}
      </Dialog>

      <Dialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={`Delete ${def.label}?`}
      >
        <p className="text-sm text-muted-foreground">
          This removes the object, its {count} record{count === 1 ? "" : "s"} and its sidebar tab.
          It cannot be undone.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setConfirmDelete(false)}>
            Cancel
          </Button>
          <Button onClick={() => void remove()} disabled={busy} data-testid="confirm-delete-object">
            Delete object
          </Button>
        </div>
      </Dialog>
    </>
  );
}
