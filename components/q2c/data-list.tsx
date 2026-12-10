"use client";

import { useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Download,
  Rows3,
  Search,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { toCsv } from "@/lib/csv";
import { cn } from "@/lib/utils";
import { ColumnsMenu, FiltersMenu, GroupByMenu, ViewsMenu } from "@/components/q2c/list-menus";
import { useListView } from "@/components/q2c/use-list-view";
import {
  facetColumns,
  groupRows,
  nextSort,
  shownValue,
  visibleRows,
  type View,
} from "@/lib/list/view";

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

export interface BulkAction<T> {
  id: string;
  label: string;
  /** Only these selected rows are acted on; others are skipped and counted. */
  eligible?: (r: T) => boolean;
  /** Resolves to a short result message shown after the action. */
  run: (rows: T[]) => Promise<string>;
  /** Ask first, with this text, when set. */
  confirm?: (count: number) => string;
}

/**
 * The shared list view for every record type: search, status filter, sortable columns, column picker,
 * density and CSV export. The chosen view is remembered in this browser (preferences only, no record data).
 */
export function DataList<T>({
  storageKey,
  rows: allRows,
  columns,
  rowKey,
  caption,
  filter,
  defaultSort,
  exportName,
  testId,
  bulk,
  scope,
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
  /** Row selection with actions on the selected rows. */
  bulk?: BulkAction<T>[];
  /** Adds a "Mine" toggle that keeps only the rows this returns true for. */
  scope?: { label: string; mine: (r: T) => boolean };
}) {
  const [mineOnly, setMineOnly] = useState(false);
  const rows = useMemo(
    () => (mineOnly && scope ? allRows.filter(scope.mine) : allRows),
    // `scope.mine` is rebuilt every render, so key on the toggle and the rows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allRows, mineOnly],
  );
  // Mounted only after the records load in the browser, so reading the saved view here cannot mismatch the server HTML.
  const {
    view,
    setView,
    query,
    setQuery,
    saved,
    viewName,
    setViewName,
    saveView,
    applyView,
    deleteView,
  } = useListView(storageKey, columns, defaultSort);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkMsg, setBulkMsg] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [pendingAction, setPendingAction] = useState<BulkAction<T> | null>(null);

  const shown = columns.filter((c) => !view.hidden.includes(c.id));

  const visible = useMemo(
    () => visibleRows(rows, query, view, columns, filter),
    [rows, query, view, columns, filter],
  );

  // Columns with a handful of distinct values can be filtered and grouped; the values come from the rows.
  const facetCols = useMemo(() => facetColumns(rows, columns), [rows, columns]);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const groups = useMemo(() => {
    const gc = view.group ? facetCols.find((f) => f.col.id === view.group)?.col : undefined;
    return gc ? groupRows(visible, gc) : null;
  }, [view.group, facetCols, visible]);
  const facetCount = Object.keys(view.facets).length;

  function toggleSort(id: string) {
    setView((v) => ({ ...v, sort: nextSort(v.sort, id) }));
  }

  const chosen = useMemo(
    () => rows.filter((r) => selected.has(rowKey(r))),
    [rows, selected, rowKey],
  );
  const allVisibleSelected = visible.length > 0 && visible.every((r) => selected.has(rowKey(r)));
  const toggleAll = () =>
    setSelected((cur) => {
      const next = new Set(cur);
      if (allVisibleSelected) visible.forEach((r) => next.delete(rowKey(r)));
      else visible.forEach((r) => next.add(rowKey(r)));
      return next;
    });
  const toggleOne = (r: T) =>
    setSelected((cur) => {
      const next = new Set(cur);
      const k = rowKey(r);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  async function runBulk(a: BulkAction<T>) {
    const targets = chosen.filter((r) => (a.eligible ? a.eligible(r) : true));
    setPendingAction(null);
    if (targets.length === 0) {
      setBulkMsg(`None of the ${chosen.length} selected can be changed this way.`);
      return;
    }
    setBulkBusy(true);
    try {
      const skipped = chosen.length - targets.length;
      const msg = await a.run(targets);
      setBulkMsg(skipped ? `${msg} ${skipped} skipped.` : msg);
      setSelected(new Set());
    } catch (e) {
      setBulkMsg(e instanceof Error ? e.message : "That did not work.");
    } finally {
      setBulkBusy(false);
    }
  }

  function exportCsv(only?: T[]) {
    const cols = shown;
    const csv = toCsv(
      cols.map((c) => c.header),
      (only ?? visible).map((r) => cols.map((c) => (c.text ?? c.sort)?.(r) ?? "")),
    );
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${exportName}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const renderRow = (r: T) => (
    <tr
      key={rowKey(r)}
      className={cn(
        "border-b border-border hover:bg-muted/60",
        selected.has(rowKey(r)) && "bg-muted/60",
      )}
    >
      {bulk ? (
        <td className={cn("w-8 pr-2", pad)}>
          <input
            type="checkbox"
            className="size-5 align-middle"
            aria-label={`Select ${String((columns[0]!.text ?? columns[0]!.sort)?.(r) ?? rowKey(r))}`}
            checked={selected.has(rowKey(r))}
            onChange={() => toggleOne(r)}
          />
        </td>
      ) : null}
      {shown.map((c, i) =>
        i === 0 ? (
          <th key={c.id} scope="row" className={cn("pr-3 text-left font-medium", pad)}>
            {c.cell(r)}
          </th>
        ) : (
          <td
            key={c.id}
            className={cn("pr-3 last:pr-0", pad, c.align === "right" && "text-right tabular-nums")}
          >
            {c.cell(r)}
          </td>
        ),
      )}
    </tr>
  );

  const filtered = Boolean(query.trim() || view.filter || facetCount);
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
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {scope ? (
            <button
              type="button"
              aria-pressed={mineOnly}
              data-testid="mine-toggle"
              onClick={() => setMineOnly((v) => !v)}
              className={cn(
                "inline-flex h-8 items-center rounded-full border px-3 text-sm",
                mineOnly
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-card hover:bg-muted",
              )}
            >
              {scope.label}
            </button>
          ) : null}
          {facetCols.length ? (
            <FiltersMenu facetCols={facetCols} facets={view.facets} setView={setView} />
          ) : null}
          {facetCols.length ? (
            <GroupByMenu
              facetCols={facetCols}
              group={view.group}
              onGroup={(group) => {
                setCollapsed(new Set());
                setView((v) => ({ ...v, group }));
              }}
            />
          ) : null}
          <ViewsMenu
            saved={saved}
            onApply={applyView}
            onDelete={deleteView}
            viewName={viewName}
            onViewName={setViewName}
            onSave={saveView}
          />
          <ColumnsMenu columns={columns.slice(1)} hidden={view.hidden} setView={setView} />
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
            onClick={() => exportCsv()}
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
                setView((v) => ({ ...v, filter: "", facets: {} }));
              }}
            >
              <X aria-hidden className="size-3" /> Clear filters
            </button>
          </>
        ) : null}
      </p>

      {bulk && chosen.length > 0 ? (
        <div
          role="region"
          aria-label="Bulk actions"
          data-testid="bulk-bar"
          className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-muted px-3 py-2 text-sm"
        >
          <span className="font-medium">{chosen.length} selected</span>
          <Button type="button" variant="outline" size="sm" onClick={() => exportCsv(chosen)}>
            <Download aria-hidden className="size-4" /> Export selected
          </Button>
          {bulk.map((a) => (
            <Button
              key={a.id}
              type="button"
              variant="outline"
              size="sm"
              disabled={bulkBusy}
              onClick={() => (a.confirm ? setPendingAction(a) : void runBulk(a))}
            >
              {a.label}
            </Button>
          ))}
          <Button type="button" variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
            Clear selection
          </Button>
          {pendingAction ? (
            <span
              role="alertdialog"
              aria-label="Confirm bulk action"
              className="flex w-full flex-wrap items-center gap-2"
            >
              <span>
                {pendingAction.confirm!(
                  chosen.filter((r) => (pendingAction.eligible ? pendingAction.eligible(r) : true))
                    .length,
                )}
              </span>
              <Button
                type="button"
                size="sm"
                onClick={() => void runBulk(pendingAction)}
                disabled={bulkBusy}
              >
                Confirm
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setPendingAction(null)}
              >
                Cancel
              </Button>
            </span>
          ) : null}
        </div>
      ) : null}
      {bulkMsg ? (
        <p role="status" className="mt-2 text-sm" data-testid="bulk-result">
          {bulkMsg}
        </p>
      ) : null}

      <div className="mt-2 relative overflow-x-auto">
        <table className="w-full min-w-[32rem] border-collapse text-sm" data-testid={testId}>
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-b border-border text-left">
              {bulk ? (
                <th scope="col" className={cn("w-8 pr-2", pad)}>
                  <input
                    type="checkbox"
                    className="size-5 align-middle"
                    aria-label="Select all shown rows"
                    checked={allVisibleSelected}
                    onChange={toggleAll}
                  />
                </th>
              ) : null}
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
            {groups
              ? groups.flatMap(([key, items]) => {
                  const open = !collapsed.has(key);
                  return [
                    <tr key={`g:${key}`} className="border-b border-border bg-muted/50">
                      <td colSpan={shown.length + (bulk ? 1 : 0)} className={cn("pr-3", pad)}>
                        <button
                          type="button"
                          aria-expanded={open}
                          data-testid="group-header"
                          onClick={() =>
                            setCollapsed((cur) => {
                              const next = new Set(cur);
                              if (next.has(key)) next.delete(key);
                              else next.add(key);
                              return next;
                            })
                          }
                          className="inline-flex items-center gap-1.5 font-semibold"
                        >
                          {open ? (
                            <ChevronDown aria-hidden className="size-4" />
                          ) : (
                            <ChevronRight aria-hidden className="size-4" />
                          )}
                          {shownValue(key)}
                          <span className="font-normal text-muted-foreground">
                            ({items.length})
                          </span>
                        </button>
                      </td>
                    </tr>,
                    ...(open ? items.map(renderRow) : []),
                  ];
                })
              : visible.map(renderRow)}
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
