"use client";

import { getSettings } from "@/lib/q2c/settings";
import { useEffect, useId, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Columns3,
  Filter,
  Layers,
  Bookmark,
  Download,
  Trash2,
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

interface SavedView extends View {
  id: string;
  name: string;
  query: string;
}

const MAX_SAVED_VIEWS = 8;

interface View {
  sort: { id: string; dir: "asc" | "desc" } | null;
  filter: string;
  density: "comfortable" | "compact";
  hidden: string[];
  /** Column id the rows are grouped by, or null. */
  group: string | null;
  /** Value filters by column id. Combined with the status chips and search (all must match). */
  facets: Record<string, string>;
}

/** A column is filterable and groupable when it has a handful of distinct values (not an id or a date). */
const MAX_DISTINCT = 40;
const valueOf = <T,>(c: Column<T>, r: T): string => String((c.text ?? c.sort)?.(r) ?? "").trim();
const shownValue = (v: string) => (v === "" ? "None" : v.charAt(0).toUpperCase() + v.slice(1));
const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

/**
 * The shared list view for every record type: search, status filter, sortable columns, column picker,
 * density and CSV export. The chosen view is remembered in this browser (preferences only, no record data).
 */
function cleanGroup<T>(g: unknown, columns: Column<T>[]): string | null {
  return typeof g === "string" && columns.some((c) => c.id === g && (c.text ?? c.sort)) ? g : null;
}
function cleanFacets<T>(f: unknown, columns: Column<T>[]): Record<string, string> {
  if (!f || typeof f !== "object") return {};
  return Object.fromEntries(
    Object.entries(f as Record<string, unknown>).filter(
      ([id, v]) => typeof v === "string" && columns.some((c) => c.id === id && (c.text ?? c.sort)),
    ),
  ) as Record<string, string>;
}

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
  const lsKey = `q2c:view:${storageKey}`;
  const [mineOnly, setMineOnly] = useState(false);
  const rows = useMemo(
    () => (mineOnly && scope ? allRows.filter(scope.mine) : allRows),
    // `scope.mine` is rebuilt every render, so key on the toggle and the rows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allRows, mineOnly],
  );
  // Mounted only after the records load in the browser, so reading the saved view here cannot mismatch the server HTML.
  const [view, setView] = useState<View>(() => {
    const base: View = {
      sort: defaultSort ?? null,
      filter: "",
      density: getSettings().density,
      hidden: columns.filter((c) => c.optional).map((c) => c.id),
      group: null,
      facets: {},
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
        group: cleanGroup(v.group, columns),
        facets: cleanFacets(v.facets, columns),
      };
    } catch {
      return base; // a corrupt saved view is ignored
    }
  });
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkMsg, setBulkMsg] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [pendingAction, setPendingAction] = useState<BulkAction<T> | null>(null);
  const savedKey = `q2c:view:saved:${storageKey}`;
  const [saved, setSaved] = useState<SavedView[]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(savedKey) ?? "[]");
      return Array.isArray(v)
        ? v
            .filter((x) => x && typeof x.id === "string" && typeof x.name === "string")
            .slice(0, MAX_SAVED_VIEWS)
        : [];
    } catch {
      return [];
    }
  });
  const [viewName, setViewName] = useState("");
  const viewsId = useId();

  useEffect(() => {
    try {
      localStorage.setItem(lsKey, JSON.stringify(view));
    } catch {
      /* storage unavailable: the view just is not remembered */
    }
  }, [view, lsKey]);

  useEffect(() => {
    try {
      localStorage.setItem(savedKey, JSON.stringify(saved));
    } catch {
      /* storage unavailable */
    }
  }, [saved, savedKey]);

  const shown = columns.filter((c) => !view.hidden.includes(c.id));

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    let out = rows.filter((r) => {
      if (view.filter && filter && filter.get(r) !== view.filter) return false;
      for (const [id, want] of Object.entries(view.facets)) {
        const c = columns.find((x) => x.id === id);
        if (c && valueOf(c, r) !== want) return false;
      }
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

  // Columns with a handful of distinct values can be filtered and grouped; the values come from the rows.
  const facetCols = useMemo(
    () =>
      columns.flatMap((c, i) => {
        // The first column is the record's own name or number: every value differs, so skip it.
        if (i === 0 || !(c.text ?? c.sort)) return [];
        const values = [...new Set(rows.map((r) => valueOf(c, r)))].sort(natural);
        // A long list where every value differs (amounts, dates, ids) is not worth filtering or grouping by.
        const unique = rows.length > 8 && values.length === rows.length;
        // Dates and timestamps are better sorted than filtered.
        if (values.some((v) => /^\d{4}-\d{2}-\d{2}/.test(v))) return [];
        return values.length >= 1 && values.length <= MAX_DISTINCT && !unique
          ? [{ col: c, values }]
          : [];
      }),
    [rows, columns],
  );
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const groups = useMemo(() => {
    const gc = view.group ? facetCols.find((f) => f.col.id === view.group)?.col : undefined;
    if (!gc) return null;
    const by = new Map<string, T[]>();
    for (const r of visible) {
      const k = valueOf(gc, r);
      by.set(k, [...(by.get(k) ?? []), r]);
    }
    return [...by.entries()].sort(([a], [b]) => natural(a, b));
  }, [view.group, facetCols, visible]);
  const facetCount = Object.keys(view.facets).length;

  function toggleSort(id: string) {
    setView((v) => ({
      ...v,
      sort:
        v.sort?.id !== id ? { id, dir: "asc" } : v.sort.dir === "asc" ? { id, dir: "desc" } : null,
    }));
  }

  function saveView() {
    const name = viewName.trim();
    if (!name || saved.length >= MAX_SAVED_VIEWS) return;
    const id = `v${Date.now().toString(36)}`;
    setSaved((cur) =>
      [...cur.filter((v) => v.name !== name), { ...view, id, name, query }].slice(-MAX_SAVED_VIEWS),
    );
    setViewName("");
  }
  function applyView(v: SavedView) {
    const { id: _i, name: _n, query: q, ...rest } = v;
    void _i;
    void _n;
    setView({
      sort: rest.sort && columns.some((c) => c.id === rest.sort!.id && c.sort) ? rest.sort : null,
      filter: typeof rest.filter === "string" ? rest.filter : "",
      density: rest.density === "compact" ? "compact" : "comfortable",
      hidden: (rest.hidden ?? []).filter((h) => columns.some((c) => c.id === h)),
      group: cleanGroup(rest.group, columns),
      facets: cleanFacets(rest.facets, columns),
    });
    setQuery(typeof q === "string" ? q : "");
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
            <details className="relative" data-testid="filters-menu">
              <summary className="inline-flex h-8 cursor-pointer list-none items-center gap-2 rounded-full border border-border bg-card px-3 text-sm hover:bg-muted">
                <Filter aria-hidden className="size-4" /> Filters
                {facetCount ? (
                  <span className="rounded-full bg-primary px-1.5 text-xs text-primary-foreground">
                    {facetCount}
                  </span>
                ) : null}
              </summary>
              <div className="absolute right-0 z-20 mt-2 grid w-64 max-sm:fixed max-sm:inset-x-4 max-sm:w-auto grid-cols-[minmax(0,1fr)] gap-2 rounded-xl border border-border bg-card p-3 shadow-lg">
                {facetCols.map(({ col, values }) => (
                  <label key={col.id} className="grid gap-1 text-xs text-muted-foreground">
                    {col.header}
                    <select
                      className="h-8 w-full min-w-0 rounded-lg border border-border bg-card px-2 text-sm text-foreground"
                      value={view.facets[col.id] ?? ""}
                      onChange={(e) =>
                        setView((v) => {
                          const next = { ...v.facets };
                          if (e.target.value === "") delete next[col.id];
                          else next[col.id] = e.target.value;
                          return { ...v, facets: next };
                        })
                      }
                    >
                      <option value="">Any</option>
                      {values.map((x) => (
                        <option key={x} value={x}>
                          {shownValue(x)}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            </details>
          ) : null}
          {facetCols.length ? (
            <label className="inline-flex h-8 items-center gap-2 rounded-full border border-border bg-card pl-3 text-sm">
              <Layers aria-hidden className="size-4" />
              <span>Group by</span>
              <select
                aria-label="Group by"
                data-testid="group-by"
                className="h-8 rounded-r-full bg-transparent pr-2 text-sm"
                value={view.group ?? ""}
                onChange={(e) => {
                  setCollapsed(new Set());
                  setView((v) => ({ ...v, group: e.target.value || null }));
                }}
              >
                <option value="">None</option>
                {facetCols.map(({ col }) => (
                  <option key={col.id} value={col.id}>
                    {col.header}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <details className="relative" data-testid="views-menu">
            <summary className="inline-flex h-8 cursor-pointer list-none items-center gap-2 rounded-full border border-border bg-card px-3 text-sm hover:bg-muted">
              <Bookmark aria-hidden className="size-4" /> Views
            </summary>
            <div className="absolute left-0 z-20 mt-2 w-64 max-w-[calc(100vw-3rem)] sm:left-auto sm:right-0 rounded-xl border border-border bg-card p-3 shadow-lg">
              {saved.length ? (
                <ul aria-label="Saved views" className="mb-3 grid gap-1">
                  {saved.map((v) => (
                    <li key={v.id} className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => applyView(v)}
                        className="min-w-0 truncate rounded px-1 py-1 text-left text-sm text-link underline"
                      >
                        {v.name}
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete view ${v.name}`}
                        onClick={() => setSaved((cur) => cur.filter((x) => x.id !== v.id))}
                        className="rounded p-1 text-muted-foreground hover:bg-muted"
                      >
                        <Trash2 aria-hidden className="size-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mb-3 text-xs text-muted-foreground">
                  No saved views yet. Set up search, filter, sort and columns, then save them here.
                </p>
              )}
              <label htmlFor={viewsId} className="text-xs text-muted-foreground">
                Save the current view as
              </label>
              <div className="mt-1 flex gap-2">
                <Input
                  id={viewsId}
                  value={viewName}
                  maxLength={40}
                  onChange={(e) => setViewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      saveView();
                    }
                  }}
                  className="h-8"
                />
                <Button
                  type="button"
                  size="sm"
                  onClick={saveView}
                  disabled={!viewName.trim() || saved.length >= MAX_SAVED_VIEWS}
                >
                  Save
                </Button>
              </div>
              {saved.length >= MAX_SAVED_VIEWS ? (
                <p className="mt-2 text-xs text-muted-foreground">
                  Up to {MAX_SAVED_VIEWS} views. Delete one to add another.
                </p>
              ) : null}
            </div>
          </details>
          <details className="relative">
            <summary className="inline-flex h-8 cursor-pointer list-none items-center gap-2 rounded-full border border-border bg-card px-3 text-sm hover:bg-muted">
              <Columns3 aria-hidden className="size-4" /> Columns
            </summary>
            <div className="absolute left-0 z-20 mt-2 w-48 max-w-[calc(100vw-3rem)] sm:left-auto sm:right-0 rounded-xl border border-border bg-card p-3 shadow-lg">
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
