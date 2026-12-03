"use client";

import { getSettings } from "@/lib/q2c/settings";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Columns3,
  Download,
  Rows3,
  Search,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { toCsv } from "@/lib/csv";
import { cn } from "@/lib/utils";

export interface Column<T> {
  id: string;
  header: string;
  /** What the cell shows. The first column is the row header (a link to the record). */
  cell: (row: T) => React.ReactNode;
  /** Sort key. Columns without one are not sortable. */
  sort?: (row: T) => string | number;
  /** Plain value for CSV export and search. Defaults to the sort key. */
  text?: (row: T) => string | number;
  align?: "right";
  /** Hidden until the user turns the column on. */
  optional?: boolean;
}

interface View {
  sort: { id: string; dir: "asc" | "desc" } | null;
  filter: string;
  density: "comfortable" | "compact";
  hidden: string[];
}

/**
 * The shared list view for every record type: search, status filter, sortable columns, column picker,
 * density and CSV export. The chosen view is remembered in this browser (preferences only, no record data).
 */
export function DataList<T>({
  storageKey,
  rows,
  columns,
  rowKey,
  caption,
  filter,
  defaultSort,
  exportName,
  testId,
}: {
  storageKey: string;
  rows: T[];
  columns: Column<T>[];
  rowKey: (r: T) => string;
  caption: string;
  filter?: {
    label: string;
    options: Array<{ value: string; label: string }>;
    get: (r: T) => string;
  };
  defaultSort?: View["sort"];
  exportName: string;
  testId?: string;
}) {
  const lsKey = `q2c:view:${storageKey}`;
  // Mounted only after the records load in the browser, so reading the saved view here cannot mismatch the server HTML.
  const [view, setView] = useState<View>(() => {
    const base: View = {
      sort: defaultSort ?? null,
      filter: "",
      density: getSettings().density,
      hidden: columns.filter((c) => c.optional).map((c) => c.id),
    };
    try {
      const raw = localStorage.getItem(lsKey);
      if (!raw) return base;
      const v = JSON.parse(raw) as Partial<View>;
      return {
        sort: v.sort && columns.some((c) => c.id === v.sort!.id && c.sort) ? v.sort : base.sort,
        filter: typeof v.filter === "string" ? v.filter : base.filter,
        density: v.density === "compact" ? "compact" : "comfortable",
        hidden: Array.isArray(v.hidden)
          ? v.hidden.filter((id) => columns.some((c) => c.id === id))
          : base.hidden,
      };
    } catch {
      return base; // a corrupt saved view is ignored
    }
  });
  const [query, setQuery] = useState("");

  useEffect(() => {
    try {
      localStorage.setItem(lsKey, JSON.stringify(view));
    } catch {
      /* storage unavailable: the view just is not remembered */
    }
  }, [view, lsKey]);

  const shown = columns.filter((c) => !view.hidden.includes(c.id));

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    let out = rows.filter((r) => {
      if (view.filter && filter && filter.get(r) !== view.filter) return false;
      if (!q) return true;
      return columns.some((c) =>
        String((c.text ?? c.sort)?.(r) ?? "")
          .toLowerCase()
          .includes(q),
      );
    });
    const s = view.sort && columns.find((c) => c.id === view.sort!.id)?.sort;
    if (s && view.sort) {
      const dir = view.sort.dir === "asc" ? 1 : -1;
      out = [...out].sort((a, b) => {
        const x = s(a);
        const y = s(b);
        return (
          (typeof x === "number" && typeof y === "number"
            ? x - y
            : String(x).localeCompare(String(y))) * dir
        );
      });
    }
    return out;
  }, [rows, query, view, columns, filter]);

  function toggleSort(id: string) {
    setView((v) => ({
      ...v,
      sort:
        v.sort?.id !== id ? { id, dir: "asc" } : v.sort.dir === "asc" ? { id, dir: "desc" } : null,
    }));
  }

  function exportCsv() {
    const cols = shown;
    const csv = toCsv(
      cols.map((c) => c.header),
      visible.map((r) => cols.map((c) => (c.text ?? c.sort)?.(r) ?? "")),
    );
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${exportName}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const filtered = Boolean(query.trim() || view.filter);
  const pad = view.density === "compact" ? "py-1" : "py-2.5";

  return (
    <div className="mt-6">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-xs">
          <Search
            aria-hidden
            className="pointer-events-none absolute left-3 top-3 size-4 text-muted-foreground"
          />
          <Input
            type="search"
            aria-label={`Search ${caption.toLowerCase()}`}
            placeholder="Search"
            className="pl-9"
            value={query}
            maxLength={80}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {filter ? (
          <div role="group" aria-label={filter.label} className="flex flex-wrap gap-2">
            {[{ value: "", label: "All" }, ...filter.options].map((o) => (
              <button
                key={o.value || "all"}
                type="button"
                aria-pressed={view.filter === o.value}
                onClick={() => setView((v) => ({ ...v, filter: o.value }))}
                className={cn(
                  "rounded-full border border-border px-3 py-1.5 text-sm",
                  view.filter === o.value
                    ? "bg-primary text-primary-foreground"
                    : "bg-card hover:bg-muted",
                )}
              >
                {o.label}
              </button>
            ))}
          </div>
        ) : null}
        <div className="ml-auto flex items-center gap-2">
          <details className="relative">
            <summary className="inline-flex h-8 cursor-pointer list-none items-center gap-2 rounded-full border border-border bg-card px-3 text-sm hover:bg-muted">
              <Columns3 aria-hidden className="size-4" /> Columns
            </summary>
            <div className="absolute right-0 z-20 mt-2 w-48 rounded-xl border border-border bg-card p-3 shadow-lg">
              <fieldset>
                <legend className="sr-only">Visible columns</legend>
                {columns.slice(1).map((c) => (
                  <label key={c.id} className="flex items-center gap-2 py-1 text-sm">
                    <input
                      type="checkbox"
                      checked={!view.hidden.includes(c.id)}
                      onChange={(e) =>
                        setView((v) => ({
                          ...v,
                          hidden: e.target.checked
                            ? v.hidden.filter((h) => h !== c.id)
                            : [...v.hidden, c.id],
                        }))
                      }
                    />
                    {c.header}
                  </label>
                ))}
              </fieldset>
            </div>
          </details>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-pressed={view.density === "compact"}
            onClick={() =>
              setView((v) => ({
                ...v,
                density: v.density === "compact" ? "comfortable" : "compact",
              }))
            }
          >
            <Rows3 aria-hidden className="size-4" />{" "}
            {view.density === "compact" ? "Compact" : "Comfortable"}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={exportCsv}
            disabled={visible.length === 0}
          >
            <Download aria-hidden className="size-4" /> Export CSV
          </Button>
        </div>
      </div>

      <p role="status" className="mt-3 text-sm text-muted-foreground" data-testid="list-count">
        {filtered ? `${visible.length} of ${rows.length}` : rows.length}{" "}
        {rows.length === 1 ? "record" : "records"}
        {filtered ? (
          <>
            {" "}
            <button
              type="button"
              className="inline-flex items-center gap-1 text-link underline"
              onClick={() => {
                setQuery("");
                setView((v) => ({ ...v, filter: "" }));
              }}
            >
              <X aria-hidden className="size-3" /> Clear filters
            </button>
          </>
        ) : null}
      </p>

      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[32rem] border-collapse text-sm" data-testid={testId}>
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-b border-border text-left">
              {shown.map((c) => {
                const active = view.sort?.id === c.id ? view.sort : null;
                return (
                  <th
                    key={c.id}
                    scope="col"
                    aria-sort={
                      active ? (active.dir === "asc" ? "ascending" : "descending") : undefined
                    }
                    className={cn("pr-3 font-semibold", pad, c.align === "right" && "text-right")}
                  >
                    {c.sort ? (
                      <button
                        type="button"
                        onClick={() => toggleSort(c.id)}
                        className="inline-flex items-center gap-1 rounded hover:text-link"
                      >
                        {c.header}
                        {active ? (
                          active.dir === "asc" ? (
                            <ArrowUp aria-hidden className="size-3.5" />
                          ) : (
                            <ArrowDown aria-hidden className="size-3.5" />
                          )
                        ) : (
                          <ArrowUpDown aria-hidden className="size-3.5 text-muted-foreground" />
                        )}
                      </button>
                    ) : (
                      c.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr key={rowKey(r)} className="border-b border-border hover:bg-muted/60">
                {shown.map((c, i) =>
                  i === 0 ? (
                    <th key={c.id} scope="row" className={cn("pr-3 text-left font-medium", pad)}>
                      {c.cell(r)}
                    </th>
                  ) : (
                    <td
                      key={c.id}
                      className={cn(
                        "pr-3 last:pr-0",
                        pad,
                        c.align === "right" && "text-right tabular-nums",
                      )}
                    >
                      {c.cell(r)}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {visible.length === 0 && rows.length > 0 ? (
        <p role="status" className="mt-4 text-muted-foreground">
          Nothing matches. Try a different search or clear the filters.
        </p>
      ) : null}
    </div>
  );
}
