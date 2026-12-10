/**
 * The pure parts of the shared record list: the remembered view, filtering, sorting, filterable columns
 * and grouping. No React and no storage access, so each piece can be tested on its own.
 */

/** What these functions read from a list column. */
export interface ListColumn<T> {
  id: string;
  /** Sort key. Columns without one are not sortable. */
  sort?: (row: T) => string | number;
  /** Plain value for CSV export and search. Defaults to the sort key. */
  text?: (row: T) => string | number;
  optional?: boolean;
}

export interface View {
  sort: { id: string; dir: "asc" | "desc" } | null;
  filter: string;
  density: "comfortable" | "compact";
  hidden: string[];
  /** Column id the rows are grouped by, or null. */
  group: string | null;
  /** Value filters by column id. Combined with the status chips and search (all must match). */
  facets: Record<string, string>;
}

export interface SavedView extends View {
  id: string;
  name: string;
  query: string;
}

export const MAX_SAVED_VIEWS = 8;

/** A column is filterable and groupable when it has a handful of distinct values (not an id or a date). */
export const MAX_DISTINCT = 40;
export const valueOf = <T>(c: ListColumn<T>, r: T): string =>
  String((c.text ?? c.sort)?.(r) ?? "").trim();
export const shownValue = (v: string) =>
  v === "" ? "None" : v.charAt(0).toUpperCase() + v.slice(1);
export const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

export function cleanGroup<T>(g: unknown, columns: ListColumn<T>[]): string | null {
  return typeof g === "string" && columns.some((c) => c.id === g && (c.text ?? c.sort)) ? g : null;
}
export function cleanFacets<T>(f: unknown, columns: ListColumn<T>[]): Record<string, string> {
  if (!f || typeof f !== "object") return {};
  return Object.fromEntries(
    Object.entries(f as Record<string, unknown>).filter(
      ([id, v]) => typeof v === "string" && columns.some((c) => c.id === id && (c.text ?? c.sort)),
    ),
  ) as Record<string, string>;
}

/** The view remembered in this browser, checked against today's columns. Falls back to `base`. */
export function restoreView<T>(raw: string | null, base: View, columns: ListColumn<T>[]): View {
  try {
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
}

/** The saved views remembered in this browser; anything malformed is dropped. */
export function restoreSavedViews(raw: string | null): SavedView[] {
  try {
    const v = JSON.parse(raw ?? "[]");
    return Array.isArray(v)
      ? v
          .filter((x) => x && typeof x.id === "string" && typeof x.name === "string")
          .slice(0, MAX_SAVED_VIEWS)
      : [];
  } catch {
    return [];
  }
}

/** The view and search a saved view stands for, checked against today's columns. */
export function openSavedView<T>(
  v: SavedView,
  columns: ListColumn<T>[],
): { view: View; query: string } {
  const { id: _i, name: _n, query: q, ...rest } = v;
  void _i;
  void _n;
  return {
    view: {
      sort: rest.sort && columns.some((c) => c.id === rest.sort!.id && c.sort) ? rest.sort : null,
      filter: typeof rest.filter === "string" ? rest.filter : "",
      density: rest.density === "compact" ? "compact" : "comfortable",
      hidden: (rest.hidden ?? []).filter((h) => columns.some((c) => c.id === h)),
      group: cleanGroup(rest.group, columns),
      facets: cleanFacets(rest.facets, columns),
    },
    query: typeof q === "string" ? q : "",
  };
}

/** Clicking a header: ascending, then descending, then unsorted. */
export function nextSort(sort: View["sort"], id: string): View["sort"] {
  return sort?.id !== id ? { id, dir: "asc" } : sort.dir === "asc" ? { id, dir: "desc" } : null;
}

/** The rows that match the status filter, value filters and search, in the chosen order. */
export function visibleRows<T>(
  rows: T[],
  query: string,
  view: View,
  columns: ListColumn<T>[],
  filter?: { get: (r: T) => string },
): T[] {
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
}

/** Columns with a handful of distinct values can be filtered and grouped; the values come from the rows. */
export function facetColumns<T, C extends ListColumn<T>>(
  rows: T[],
  columns: C[],
): Array<{ col: C; values: string[] }> {
  return columns.flatMap((c, i) => {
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
  });
}

/** Rows bucketed by the group column's value, buckets in natural order. */
export function groupRows<T>(rows: T[], by: ListColumn<T>): Array<[string, T[]]> {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = valueOf(by, r);
    m.set(k, [...(m.get(k) ?? []), r]);
  }
  return [...m.entries()].sort(([a], [b]) => natural(a, b));
}
