"use client";

import { useEffect, useState } from "react";
import { getSettings } from "@/lib/q2c/settings";
import {
  MAX_SAVED_VIEWS,
  openSavedView,
  restoreSavedViews,
  restoreView,
  type ListColumn,
  type SavedView,
  type View,
} from "@/lib/list/view";

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // storage unavailable: start from the defaults
  }
}

/**
 * A list's view (sort, filters, columns, density, grouping), its search, and its saved views, all
 * remembered in this browser under `storageKey`. Preferences only: no record data is stored.
 * Call it only after the records load in the browser, so reading storage cannot mismatch server HTML.
 */
export function useListView<T>(
  storageKey: string,
  columns: ListColumn<T>[],
  defaultSort?: View["sort"],
) {
  const lsKey = `q2c:view:${storageKey}`;
  const savedKey = `q2c:view:saved:${storageKey}`;
  const [view, setView] = useState<View>(() =>
    restoreView(
      readStorage(lsKey),
      {
        sort: defaultSort ?? null,
        filter: "",
        density: getSettings().density,
        hidden: columns.filter((c) => c.optional).map((c) => c.id),
        group: null,
        facets: {},
      },
      columns,
    ),
  );
  const [query, setQuery] = useState("");
  const [saved, setSaved] = useState<SavedView[]>(() => restoreSavedViews(readStorage(savedKey)));
  const [viewName, setViewName] = useState("");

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
    const next = openSavedView(v, columns);
    setView(next.view);
    setQuery(next.query);
  }
  const deleteView = (id: string) => setSaved((cur) => cur.filter((x) => x.id !== id));

  return {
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
  };
}
