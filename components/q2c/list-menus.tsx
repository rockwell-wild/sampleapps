"use client";

import { useId } from "react";
import { Bookmark, Columns3, Filter, Layers, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { MAX_SAVED_VIEWS, shownValue, type SavedView, type View } from "@/lib/list/view";

/** The record list's toolbar menus. The list owns the view; these render it and report changes. */

type SetView = React.Dispatch<React.SetStateAction<View>>;
type Facet = { col: { id: string; header: string }; values: string[] };

export function FiltersMenu({
  facetCols,
  facets,
  setView,
}: {
  facetCols: Facet[];
  facets: View["facets"];
  setView: SetView;
}) {
  const facetCount = Object.keys(facets).length;
  return (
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
              value={facets[col.id] ?? ""}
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
  );
}

export function GroupByMenu({
  facetCols,
  group,
  onGroup,
}: {
  facetCols: Facet[];
  group: string | null;
  onGroup: (id: string | null) => void;
}) {
  return (
    <label className="inline-flex h-8 items-center gap-2 rounded-full border border-border bg-card pl-3 text-sm">
      <Layers aria-hidden className="size-4" />
      <span>Group by</span>
      <select
        aria-label="Group by"
        data-testid="group-by"
        className="h-8 rounded-r-full bg-transparent pr-2 text-sm"
        value={group ?? ""}
        onChange={(e) => onGroup(e.target.value || null)}
      >
        <option value="">None</option>
        {facetCols.map(({ col }) => (
          <option key={col.id} value={col.id}>
            {col.header}
          </option>
        ))}
      </select>
    </label>
  );
}

export function ViewsMenu({
  saved,
  onApply,
  onDelete,
  viewName,
  onViewName,
  onSave,
}: {
  saved: SavedView[];
  onApply: (v: SavedView) => void;
  onDelete: (id: string) => void;
  viewName: string;
  onViewName: (v: string) => void;
  onSave: () => void;
}) {
  const viewsId = useId();
  return (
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
                  onClick={() => onApply(v)}
                  className="min-w-0 truncate rounded px-1 py-1 text-left text-sm text-link underline"
                >
                  {v.name}
                </button>
                <button
                  type="button"
                  aria-label={`Delete view ${v.name}`}
                  onClick={() => onDelete(v.id)}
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
            onChange={(e) => onViewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                onSave();
              }
            }}
            className="h-8"
          />
          <Button
            type="button"
            size="sm"
            onClick={onSave}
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
  );
}

export function ColumnsMenu({
  columns,
  hidden,
  setView,
}: {
  columns: Array<{ id: string; header: string }>;
  hidden: string[];
  setView: SetView;
}) {
  return (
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
                checked={!hidden.includes(c.id)}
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
  );
}
