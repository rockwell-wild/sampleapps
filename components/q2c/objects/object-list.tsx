"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Settings2 } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { DataList, type Column } from "@/components/q2c/data-list";
import { RecordForm } from "@/components/q2c/objects/record-form";
import { useAccountNames } from "@/components/q2c/use-account-names";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { apiFetch, apiFetchAll } from "@/lib/api/client";
import {
  MAX_RECORDS_PER_OBJECT,
  displayValue,
  type ObjectDef,
  type ObjectRecord,
} from "@/lib/objects/types";

/** The list page of a custom object. It is the same DataList every other list uses: sort, filter, group, columns, export. */
export function ObjectList({ api }: { api: string }) {
  const [def, setDef] = useState<ObjectDef | null>(null);
  const [rows, setRows] = useState<ObjectRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const names = useAccountNames();

  const load = useCallback(
    () =>
      apiFetch<ObjectDef>(`/api/v1/objects/${api}`)
        .then((d) => {
          setDef(d);
          return apiFetchAll<ObjectRecord>(`/api/v1/objects/${d.id}/records`);
        })
        .then((r) => setRows(r.data))
        .catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not load")),
    [api],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const columns = useMemo<Column<ObjectRecord>[]>(() => {
    if (!def) return [];
    return [
      {
        id: "name",
        header: def.label,
        sort: (r) => r.name,
        cell: (r) => (
          <Link href={`/quote-to-cash/objects/${def.api}/${r.id}`} className="text-link underline">
            {r.name}
          </Link>
        ),
      },
      ...def.fields.map<Column<ObjectRecord>>((f) => {
        const text = (r: ObjectRecord) => displayValue(f, r.values[f.id], names);
        const numeric = f.type === "number" || f.type === "currency";
        return {
          id: f.id,
          header: f.label,
          align: numeric ? "right" : undefined,
          sort: numeric ? (r) => Number(r.values[f.id] ?? 0) : text,
          text,
          cell: (r) => text(r),
        };
      }),
      {
        id: "created",
        header: "Created",
        optional: true,
        sort: (r) => r.createdAt,
        text: (r) => r.createdAt.slice(0, 10),
        cell: (r) => r.createdAt.slice(0, 10),
      },
    ];
  }, [def, names]);

  if (error)
    return (
      <p role="alert" className="text-danger">
        {error}
      </p>
    );
  if (!def || !rows)
    return (
      <p role="status" className="text-muted-foreground">
        Loading…
      </p>
    );

  return (
    <>
      <Breadcrumbs items={[{ label: "Quote-to-Cash" }, { label: def.plural }]} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{def.plural}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {def.description || `A custom object. Fields are managed in the Object Manager.`}
          </p>
        </div>
        <div className="flex gap-2">
          <Link
            href={`/quote-to-cash/admin/objects/${def.id}`}
            className={buttonVariants({ variant: "outline" })}
          >
            <Settings2 aria-hidden className="size-4" /> Manage fields
          </Link>
          <Button
            onClick={() => setCreating(true)}
            disabled={rows.length >= MAX_RECORDS_PER_OBJECT}
            data-testid="new-record"
          >
            <Plus aria-hidden className="size-4" /> New {def.label.toLowerCase()}
          </Button>
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="mt-6 text-muted-foreground" data-testid="no-records">
          No {def.plural.toLowerCase()} yet.
        </p>
      ) : (
        <DataList
          storageKey={`object:${def.id}`}
          rows={rows}
          columns={columns}
          rowKey={(r) => r.id}
          caption={def.plural}
          exportName={def.api}
          testId="object-table"
          defaultSort={{ id: "created", dir: "desc" }}
        />
      )}

      <Dialog
        open={creating}
        onClose={() => setCreating(false)}
        title={`New ${def.label.toLowerCase()}`}
      >
        <RecordForm
          def={def}
          onCancel={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            void load();
          }}
        />
      </Dialog>
    </>
  );
}
