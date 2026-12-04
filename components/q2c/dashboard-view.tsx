"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Download,
  Pencil,
  Plus,
  RotateCcw,
  Settings2,
  Trash2,
} from "lucide-react";
import { ObligationsGlance } from "@/components/q2c/obligations-glance";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/field";
import { apiFetch } from "@/lib/api/client";
import {
  CAPS,
  DEFAULT_WIDGETS,
  GROUPS,
  MEASURES,
  OPEN,
  SOURCES,
  STATUSES,
  VIEWS,
  buildFacts,
  compute,
  sanitizeWidgets,
  workbookSheets,
  type Dataset,
  type Group,
  type Measure,
  type Source,
  type View,
  type Widget,
  type WidgetResult,
} from "@/lib/q2c/dashboard";
import { formatMoneyCompact } from "@/lib/money";
import { SelectBox } from "@/components/ui/select-box";
import { SelectionBar } from "@/components/q2c/selection-bar";
import { downloadCsv } from "@/lib/download";
import { buildXlsx, XLSX_MIME } from "@/lib/xlsx";
import { cn } from "@/lib/utils";

const KEY = "q2c:dashboard:v1";

function loadWidgets(): Widget[] {
  if (typeof window === "undefined") return DEFAULT_WIDGETS;
  try {
    const raw = window.localStorage.getItem(KEY);
    const v = raw ? sanitizeWidgets(JSON.parse(raw)) : null;
    if (v) return v;
  } catch {
    /* fall back to the default dashboard */
  }
  return DEFAULT_WIDGETS;
}

const newId = () => `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

interface Picking {
  any: boolean;
  has: (label: string) => boolean;
  toggle: (label: string) => void;
  name: (label: string) => string;
}

function PickBox({ label, pick }: { label: string; pick: Picking }) {
  return (
    <SelectBox
      always={pick.any}
      checked={pick.has(label)}
      onChange={() => pick.toggle(label)}
      aria-label={pick.name(label)}
    />
  );
}

/** Headline money in tiles and charts is compact ($364.5K); the exact value is in the tooltip and tables. */
const shortText = (w: Widget, r: { value: number | null; text: string }) =>
  w.measure === "net" && r.value !== null ? formatMoneyCompact(r.value, "USD") : r.text;

/** "2025-10" reads better as "Oct 2025". Only the display changes; exports keep the sortable form. */
function labelFor(w: Widget, label: string): string {
  if (w.group !== "month" || !/^\d{4}-\d{2}$/.test(label)) return label;
  const d = new Date(`${label}-01T12:00:00Z`);
  return d.toLocaleString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
}

function Bars({
  w,
  result,
  vertical,
  pick,
}: {
  w: Widget;
  result: WidgetResult;
  vertical: boolean;
  pick: Picking;
}) {
  const max = Math.max(1, ...result.rows.map((r) => Math.abs(r.value ?? 0)));
  if (vertical)
    return (
      <ul className="flex h-32 items-end gap-2" aria-label="Values">
        {result.rows.map((r) => (
          <li
            key={r.label}
            className="group/row flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
            title={`${labelFor(w, r.label)}: ${r.text}`}
          >
            <PickBox label={r.label} pick={pick} />
            <span className="text-[11px] tabular-nums">{shortText(w, r)}</span>
            <span
              aria-hidden
              className="w-full rounded-t bg-[var(--chart-total)]"
              style={{ height: `${Math.max(2, (Math.abs(r.value ?? 0) / max) * 70)}%` }}
            />
            <span className="w-full truncate text-center text-[11px] text-muted-foreground">
              {labelFor(w, r.label)}
            </span>
          </li>
        ))}
      </ul>
    );
  return (
    <ul className="grid gap-3" aria-label="Values">
      {result.rows.map((r) => (
        <li
          key={r.label}
          className="group/row grid grid-cols-[1rem_minmax(0,9rem)_1fr_auto] items-center gap-3 text-sm"
        >
          <PickBox label={r.label} pick={pick} />
          <span className="truncate" title={labelFor(w, r.label)}>
            {labelFor(w, r.label)}
          </span>
          <span aria-hidden className="h-4 rounded bg-muted">
            <span
              className="block h-4 rounded bg-[var(--chart-total)]"
              style={{ width: `${Math.max(1, (Math.abs(r.value ?? 0) / max) * 100)}%` }}
            />
          </span>
          <span className="tabular-nums" title={r.text}>
            {shortText(w, r)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function WidgetBody({ w, result }: { w: Widget; result: WidgetResult }) {
  if (w.view === "kpi" || w.group === "none")
    return (
      <p
        className="text-xl font-semibold tabular-nums sm:text-2xl"
        data-testid="kpi-value"
        title={result.total.text}
      >
        {w.measure === "net" && result.total.value !== null
          ? formatMoneyCompact(result.total.value, "USD")
          : result.total.text}
      </p>
    );
  if (result.empty) return <p className="text-sm text-muted-foreground">No data yet.</p>;
  return <RowsWidget w={w} result={result} />;
}

/** A widget with rows (table, bars or columns). Rows can be selected, exported or turned into tasks. */
function RowsWidget({ w, result }: { w: Widget; result: WidgetResult }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const chosen = result.rows.filter((r) => picked.has(r.label));
  const pick: Picking = {
    any: picked.size > 0,
    has: (l) => picked.has(l),
    toggle: (l) =>
      setPicked((p) => {
        const n = new Set(p);
        if (n.has(l)) n.delete(l);
        else n.add(l);
        return n;
      }),
    name: (l) => `Select ${l} in ${w.title}`,
  };
  return (
    <>
      {w.view !== "table" ? (
        <Bars w={w} result={result} vertical={w.view === "column"} pick={pick} />
      ) : (
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="w-6 py-1">
                <span className="sr-only">Select</span>
              </th>
              <th scope="col" className="py-1">
                {GROUPS[w.group]}
              </th>
              <th scope="col" className="py-1 text-right">
                {MEASURES[w.measure]}
              </th>
            </tr>
          </thead>
          <tbody>
            {result.rows.map((r) => (
              <tr key={r.label} className="group/row border-t border-border">
                <td className="py-1">
                  <PickBox label={r.label} pick={pick} />
                </td>
                <th scope="row" className="py-1 text-left font-normal">
                  {labelFor(w, r.label)}
                </th>
                <td className="py-1 text-right tabular-nums">{r.text}</td>
              </tr>
            ))}
            <tr className="border-t border-border font-semibold">
              <td />
              <th scope="row" className="py-1 text-left">
                Total
              </th>
              <td className="py-1 text-right tabular-nums">{result.total.text}</td>
            </tr>
          </tbody>
        </table>
      )}
      <SelectionBar
        testId={`widget-bulk-${w.id}`}
        count={chosen.length}
        onClear={() => setPicked(new Set())}
        actions={[
          {
            id: "export",
            label: "Export CSV",
            run: () => {
              downloadCsv(
                w.title,
                [GROUPS[w.group], MEASURES[w.measure]],
                chosen.map((r) => [r.label, r.text]),
              );
              return `${chosen.length} row${chosen.length === 1 ? "" : "s"} exported.`;
            },
          },
          {
            id: "tasks",
            label: "Create follow-up tasks",
            run: async () => {
              let ok = 0;
              for (const r of chosen) {
                try {
                  await apiFetch("/api/v1/tasks", {
                    method: "POST",
                    body: {
                      title: `Follow up: ${r.label} (${w.title})`,
                      note: `${MEASURES[w.measure]}: ${r.text}`,
                    },
                  });
                  ok++;
                } catch {
                  /* counted below */
                }
              }
              setPicked(new Set());
              return `${ok} task${ok === 1 ? "" : "s"} created${ok < chosen.length ? `, ${chosen.length - ok} could not be created` : ""}. See Tasks.`;
            },
          },
        ]}
      />
    </>
  );
}

type Draft = Omit<Widget, "id"> & { id: string | null };

function WidgetForm({ draft, onChange }: { draft: Draft; onChange: (d: Draft) => void }) {
  const caps = CAPS[draft.source];
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });
  const setSource = (source: Source) => {
    const c = CAPS[source];
    onChange({
      ...draft,
      source,
      measure: c.measures.includes(draft.measure) ? draft.measure : "count",
      group: c.groups.includes(draft.group) ? draft.group : "status",
      status:
        draft.status === OPEN
          ? source === "orders" || source === "lines"
            ? OPEN
            : ""
          : STATUSES[source].includes(draft.status)
            ? draft.status
            : "",
    });
  };
  const openable = draft.source === "orders" || draft.source === "lines";
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field id="wf-title" label="Title" className="sm:col-span-2">
        {(p) => (
          <Input
            {...p}
            value={draft.title}
            maxLength={60}
            onChange={(e) => set({ title: e.target.value })}
          />
        )}
      </Field>
      <Field id="wf-source" label="Data">
        {(p) => (
          <Select {...p} value={draft.source} onChange={(e) => setSource(e.target.value as Source)}>
            {Object.entries(SOURCES).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field id="wf-measure" label="Measure">
        {(p) => (
          <Select
            {...p}
            value={draft.measure}
            onChange={(e) => set({ measure: e.target.value as Measure })}
          >
            {caps.measures.map((m) => (
              <option key={m} value={m}>
                {MEASURES[m]}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field id="wf-group" label="Group by">
        {(p) => (
          <Select
            {...p}
            value={draft.group}
            onChange={(e) => {
              const group = e.target.value as Group;
              set({
                group,
                view: group === "none" ? "kpi" : draft.view === "kpi" ? "bar" : draft.view,
              });
            }}
          >
            {caps.groups.map((g) => (
              <option key={g} value={g}>
                {GROUPS[g]}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field id="wf-status" label="Only">
        {(p) => (
          <Select {...p} value={draft.status} onChange={(e) => set({ status: e.target.value })}>
            <option value="">Any status</option>
            {openable ? <option value={OPEN}>{OPEN}</option> : null}
            {STATUSES[draft.source].map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field id="wf-view" label="Show as">
        {(p) => (
          <Select
            {...p}
            value={draft.group === "none" ? "kpi" : draft.view}
            disabled={draft.group === "none"}
            onChange={(e) => set({ view: e.target.value as View })}
          >
            {(draft.group === "none"
              ? (["kpi"] as View[])
              : (["bar", "column", "table"] as View[])
            ).map((v) => (
              <option key={v} value={v}>
                {VIEWS[v]}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field id="wf-size" label="Width">
        {(p) => (
          <Select
            {...p}
            value={draft.size}
            onChange={(e) => set({ size: e.target.value as Widget["size"] })}
          >
            <option value="half">Half</option>
            <option value="full">Full</option>
          </Select>
        )}
      </Field>
    </div>
  );
}

export function DashboardView() {
  const [widgets, setWidgets] = useState<Widget[]>(loadWidgets);
  const [data, setData] = useState<Dataset | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);

  useEffect(() => {
    let off = false;
    (async () => {
      try {
        const [orders, contracts, amendments, assets, accounts] = await Promise.all(
          ["orders", "contracts", "amendments", "assets", "accounts"].map((k) =>
            apiFetch<{ data: unknown[] }>(`/api/v1/${k}`).then((r) => r.data),
          ),
        );
        if (!off) setData({ orders, contracts, amendments, assets, accounts } as Dataset);
      } catch (e) {
        if (!off) setError(e instanceof Error ? e.message : "Could not load the dashboard");
      }
    })();
    return () => {
      off = true;
    };
  }, []);

  const facts = useMemo(() => (data ? buildFacts(data) : []), [data]);
  const results = useMemo(
    () => new Map(widgets.map((w) => [w.id, compute(w, facts)])),
    [widgets, facts],
  );

  const save = (next: Widget[]) => {
    setWidgets(next);
    try {
      window.localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* the dashboard still works for this visit */
    }
  };
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= widgets.length) return;
    const next = [...widgets];
    [next[i], next[j]] = [next[j]!, next[i]!];
    save(next);
  };
  const commit = () => {
    if (!draft) return;
    const w: Widget = {
      ...draft,
      id: draft.id ?? newId(),
      title: draft.title.trim() || "Untitled",
    };
    save(draft.id ? widgets.map((x) => (x.id === w.id ? w : x)) : [...widgets, w]);
    setDraft(null);
  };

  function exportXlsx() {
    if (!data) return;
    const bytes = buildXlsx(workbookSheets(widgets, results, data));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: XLSX_MIME }));
    a.download = "quote-to-cash-dashboard.xlsx";
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const noData = data && data.orders.length === 0;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
          <p className="text-sm text-muted-foreground">
            Pipeline, closed-won deals, discounting and contract status. Fictional data.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {editMode ? (
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  setDraft({
                    title: "New report",
                    source: "orders",
                    measure: "count",
                    group: "status",
                    status: "",
                    view: "bar",
                    size: "half",
                    id: null,
                  })
                }
              >
                <Plus aria-hidden className="size-4" /> Add widget
              </Button>
              <Button size="sm" variant="outline" onClick={() => save(DEFAULT_WIDGETS)}>
                <RotateCcw aria-hidden className="size-4" /> Reset
              </Button>
            </>
          ) : null}
          <Button
            size="sm"
            variant={editMode ? "default" : "outline"}
            aria-pressed={editMode}
            onClick={() => setEditMode((v) => !v)}
          >
            <Settings2 aria-hidden className="size-4" /> {editMode ? "Done" : "Customize"}
          </Button>
          <Button size="sm" variant="outline" onClick={exportXlsx} disabled={!data}>
            <Download aria-hidden className="size-4" /> Export to Excel
          </Button>
        </div>
      </div>
      <ObligationsGlance />

      {error ? (
        <p role="alert" className="mt-3 text-danger">
          {error}
        </p>
      ) : null}
      {!data && !error ? (
        <p role="status" className="mt-3 text-muted-foreground">
          Loading the overview…
        </p>
      ) : null}
      {noData ? (
        <p className="mt-3 rounded-xl bg-muted px-4 py-3 text-sm" data-testid="dashboard-empty">
          There is no data yet.{" "}
          <Link className="text-link underline" href="/quote-to-cash/settings">
            Load the sample portfolio or closed-won deals
          </Link>{" "}
          to see the reports fill in, or start with{" "}
          <Link className="text-link underline" href="/quote-to-cash/accounts">
            an account
          </Link>
          .
        </p>
      ) : null}

      {data ? (
        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="dashboard-grid">
          {widgets.map((w, i) => {
            const r = results.get(w.id)!;
            const kpi = w.group === "none";
            return (
              <section
                key={w.id}
                aria-labelledby={`wt-${w.id}`}
                data-testid="dashboard-widget"
                className={cn(
                  "min-w-0 rounded-2xl border border-border bg-card p-4",
                  kpi
                    ? "col-span-1"
                    : w.size === "full"
                      ? "col-span-2 lg:col-span-4"
                      : "col-span-2",
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <h2 id={`wt-${w.id}`} className="text-sm font-medium text-muted-foreground">
                    {w.title}
                  </h2>
                  {editMode ? (
                    <span className="flex shrink-0 gap-0.5">
                      <Button
                        size="sm"
                        className="px-2"
                        variant="ghost"
                        aria-label={`Move ${w.title} earlier`}
                        disabled={i === 0}
                        onClick={() => move(i, -1)}
                      >
                        <ArrowLeft aria-hidden className="size-4" />
                      </Button>
                      <Button
                        size="sm"
                        className="px-2"
                        variant="ghost"
                        aria-label={`Move ${w.title} later`}
                        disabled={i === widgets.length - 1}
                        onClick={() => move(i, 1)}
                      >
                        <ArrowRight aria-hidden className="size-4" />
                      </Button>
                      <Button
                        size="sm"
                        className="px-2"
                        variant="ghost"
                        aria-label={`Edit ${w.title}`}
                        onClick={() => setDraft({ ...w })}
                      >
                        <Pencil aria-hidden className="size-4" />
                      </Button>
                      <Button
                        size="sm"
                        className="px-2"
                        variant="ghost"
                        aria-label={`Remove ${w.title}`}
                        onClick={() => save(widgets.filter((x) => x.id !== w.id))}
                      >
                        <Trash2 aria-hidden className="size-4" />
                      </Button>
                    </span>
                  ) : null}
                </div>
                <div className="mt-2">
                  <WidgetBody w={w} result={r} />
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  {SOURCES[w.source]}
                  {w.status ? `, ${w.status.toLowerCase()}` : ""}
                </p>
              </section>
            );
          })}
        </div>
      ) : null}
      {data && widgets.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">
          This dashboard is empty. Choose Customize, then Add widget, or Reset.
        </p>
      ) : null}

      <Dialog
        open={Boolean(draft)}
        onClose={() => setDraft(null)}
        title={draft?.id ? "Edit widget" : "Add widget"}
      >
        {draft ? (
          <>
            <WidgetForm draft={draft} onChange={setDraft} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setDraft(null)}>
                Cancel
              </Button>
              <Button onClick={commit}>{draft.id ? "Save widget" : "Add widget"}</Button>
            </div>
          </>
        ) : null}
      </Dialog>
    </>
  );
}
