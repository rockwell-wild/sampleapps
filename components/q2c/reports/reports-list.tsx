"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { DataList, type Column } from "@/components/q2c/data-list";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { apiFetch } from "@/lib/api/client";
import { FORMATS, type Format } from "@/lib/reports/types";

interface Item {
  id: string;
  standard: boolean;
  name: string;
  description: string;
  folder: string;
  sourceLabel: string;
  format: Format;
  updatedAt: string | null;
}
interface Source {
  id: string;
  label: string;
  records: number;
}

export function ReportsList() {
  const router = useRouter();
  const [items, setItems] = useState<Item[] | null>(null);
  const [sources, setSources] = useState<Source[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [pick, setPick] = useState("orders");

  const load = useCallback(
    () =>
      apiFetch<{ data: Item[] }>("/api/v1/reports")
        .then((r) => setItems(r.data))
        .catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not load reports")),
    [],
  );
  useEffect(() => {
    void load();
    apiFetch<{ data: Source[] }>("/api/v1/reports/sources")
      .then((r) => setSources(r.data))
      .catch(() => undefined);
  }, [load]);

  const columns = useMemo<Column<Item>[]>(
    () => [
      {
        id: "name",
        header: "Report",
        sort: (r) => r.name.toLowerCase(),
        text: (r) => r.name,
        cell: (r) => (
          <Link href={`/quote-to-cash/reports/${r.id}`} className="font-medium text-link underline">
            {r.name}
          </Link>
        ),
      },
      {
        id: "description",
        header: "Description",
        optional: true,
        text: (r) => r.description,
        cell: (r) => <span className="text-muted-foreground">{r.description}</span>,
      },
      {
        id: "folder",
        header: "Folder",
        sort: (r) => r.folder,
        text: (r) => r.folder,
        cell: (r) => r.folder,
      },
      {
        id: "type",
        header: "Report type",
        sort: (r) => r.sourceLabel,
        text: (r) => r.sourceLabel,
        cell: (r) => r.sourceLabel,
      },
      {
        id: "format",
        header: "Format",
        sort: (r) => r.format,
        text: (r) => FORMATS[r.format],
        cell: (r) => FORMATS[r.format],
      },
      {
        id: "modified",
        header: "Last modified",
        sort: (r) => r.updatedAt ?? "",
        text: (r) => (r.updatedAt ? r.updatedAt.slice(0, 10) : "Built in"),
        cell: (r) => (r.updatedAt ? r.updatedAt.slice(0, 10) : "Built in"),
      },
    ],
    [],
  );

  return (
    <>
      <Breadcrumbs items={[{ label: "Quote-to-Cash" }, { label: "Reports" }]} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Reports</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Run a standard report, or build your own over orders, lines, contracts, assets,
            accounts, obligations and any custom object. Group, filter, chart, export, and pin the
            result to a dashboard.
          </p>
        </div>
        <Button onClick={() => setCreating(true)} data-testid="new-report">
          <Plus aria-hidden className="size-4" /> New report
        </Button>
      </div>
      {error ? (
        <p role="alert" className="mt-4 text-danger">
          {error}
        </p>
      ) : null}
      {!items && !error ? (
        <p role="status" className="mt-4 text-muted-foreground">
          Loading…
        </p>
      ) : null}
      {items ? (
        <DataList
          storageKey="reports"
          rows={items}
          columns={columns}
          rowKey={(r) => r.id}
          caption="Reports"
          exportName="reports"
          testId="reports-table"
          defaultSort={{ id: "name", dir: "asc" }}
          bulk={[
            {
              id: "delete",
              label: "Delete",
              eligible: (r) => !r.standard,
              confirm: (n) =>
                `Delete ${n} report${n === 1 ? "" : "s"}? Dashboards that use them will show a notice.`,
              run: async (rows) => {
                let ok = 0;
                for (const r of rows)
                  try {
                    await apiFetch(`/api/v1/reports/${r.id}`, { method: "DELETE" });
                    ok++;
                  } catch {
                    /* counted by the caller as skipped */
                  }
                await load();
                return `${ok} report${ok === 1 ? "" : "s"} deleted.`;
              },
            },
          ]}
        />
      ) : null}

      <Dialog open={creating} onClose={() => setCreating(false)} title="New report">
        <Field
          id="nr-source"
          label="Report type"
          hint="What the report looks at. Custom objects appear here too."
        >
          {(p) => (
            <Select {...p} value={pick} onChange={(e) => setPick(e.target.value)}>
              {sources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label} ({s.records})
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setCreating(false)}>
            Cancel
          </Button>
          <Button
            onClick={() =>
              router.push(`/quote-to-cash/reports/new?source=${encodeURIComponent(pick)}`)
            }
          >
            Start report
          </Button>
        </div>
      </Dialog>
    </>
  );
}
