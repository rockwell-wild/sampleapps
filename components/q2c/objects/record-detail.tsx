"use client";

import { useAccess } from "@/components/q2c/access/use-access";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { RecordForm } from "@/components/q2c/objects/record-form";
import { useAccountNames } from "@/components/q2c/use-account-names";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { apiFetch } from "@/lib/api/client";
import { displayValue, type ObjectDef, type ObjectRecord } from "@/lib/objects/types";

export function RecordDetail({ api, recordId }: { api: string; recordId: string }) {
  const { can, why } = useAccess();
  const router = useRouter();
  const names = useAccountNames();
  const [def, setDef] = useState<ObjectDef | null>(null);
  const [rec, setRec] = useState<ObjectRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      apiFetch<ObjectDef>(`/api/v1/objects/${api}`)
        .then((d) => {
          setDef(d);
          return apiFetch<ObjectRecord>(`/api/v1/records/${recordId}`);
        })
        .then(setRec)
        .catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not load")),
    [api, recordId],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function remove() {
    setBusy(true);
    try {
      await apiFetch(`/api/v1/records/${recordId}`, { method: "DELETE" });
      router.push(`/quote-to-cash/objects/${api}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete");
      setBusy(false);
    }
  }

  if (error)
    return (
      <p role="alert" className="text-danger">
        {error}
      </p>
    );
  if (!def || !rec)
    return (
      <p role="status" className="text-muted-foreground">
        Loading…
      </p>
    );

  return (
    <>
      <Breadcrumbs
        items={[
          { label: "Quote-to-Cash" },
          { label: def.plural, href: `/quote-to-cash/objects/${def.api}` },
          { label: rec.name },
        ]}
      />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight" data-testid="record-title">
          {rec.name}
        </h1>
        <div className="flex gap-2">
          <Button
            variant="outline"
            onClick={() => setEditing(true)}
            data-testid="edit-record"
            disabled={!can("record:edit")}
            title={why("record:edit")}
          >
            <Pencil aria-hidden className="size-4" /> Edit
          </Button>
          <Button
            variant="outline"
            onClick={() => setConfirming(true)}
            disabled={!can("record:delete")}
            title={why("record:delete")}
          >
            <Trash2 aria-hidden className="size-4" /> Delete
          </Button>
        </div>
      </div>
      <dl
        className="mt-6 grid max-w-2xl gap-x-6 gap-y-3 sm:grid-cols-[12rem_1fr]"
        data-testid="record-fields"
      >
        {def.fields.map((f) => {
          const v = rec.values[f.id];
          const text = displayValue(f, v, names);
          return (
            <div key={f.id} className="contents">
              <dt className="text-sm text-muted-foreground">{f.label}</dt>
              <dd className="text-sm">
                {f.type === "lookup" && typeof v === "string" ? (
                  <Link href={`/quote-to-cash/accounts/${v}`} className="text-link underline">
                    {text}
                  </Link>
                ) : f.type === "url" && text ? (
                  <a
                    href={text}
                    rel="noopener noreferrer"
                    target="_blank"
                    className="text-link underline"
                  >
                    {text}
                  </a>
                ) : f.type === "email" && text ? (
                  <a href={`mailto:${text}`} className="text-link underline">
                    {text}
                  </a>
                ) : (
                  text || <span className="text-muted-foreground">Not set</span>
                )}
              </dd>
            </div>
          );
        })}
        <dt className="text-sm text-muted-foreground">Created</dt>
        <dd className="text-sm">{rec.createdAt.slice(0, 10)}</dd>
      </dl>

      <Dialog
        open={editing}
        onClose={() => setEditing(false)}
        title={`Edit ${def.label.toLowerCase()}`}
      >
        <RecordForm
          def={def}
          record={rec}
          onCancel={() => setEditing(false)}
          onSaved={(r) => {
            setRec(r);
            setEditing(false);
          }}
        />
      </Dialog>
      <Dialog open={confirming} onClose={() => setConfirming(false)} title={`Delete ${rec.name}?`}>
        <p className="text-sm text-muted-foreground">This cannot be undone.</p>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setConfirming(false)}>
            Cancel
          </Button>
          <Button onClick={() => void remove()} disabled={busy} data-testid="confirm-delete-record">
            Delete
          </Button>
        </div>
      </Dialog>
    </>
  );
}
