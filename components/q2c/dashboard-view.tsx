"use client";

import { LoadExamples } from "@/components/q2c/load-examples";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Copy,
  Download,
  Pencil,
  Plus,
  RefreshCw,
  Settings2,
  Trash2,
} from "lucide-react";
import { ObligationsGlance } from "@/components/q2c/obligations-glance";
import { DashCard } from "@/components/q2c/reports/dashboard-card";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/field";
import { apiFetch } from "@/lib/api/client";
import type { ComponentRun } from "@/lib/api/endpoints/dashboards";
import { resultSheet, toCell } from "@/lib/reports/export";
import {
  COMPONENT_TYPES,
  RANGES,
  type ComponentType,
  type DashComponent,
  type DashboardDef,
  type Range,
} from "@/lib/reports/types";
import { buildXlsx, XLSX_MIME, type Sheet } from "@/lib/xlsx";

interface DashItem {
  id: string;
  standard: boolean;
  name: string;
  description: string;
  components: number;
}
interface RunResponse {
  dashboard: DashboardDef & { id: string; standard: boolean };
  components: ComponentRun[];
  options: Record<string, string[]>;
  asOf: string;
}
interface ReportItem {
  id: string;
  standard: boolean;
  name: string;
  sourceLabel: string;
  measures: string[];
  grouped: boolean;
  chart: string;
}

const FILTER_LABEL: Record<string, string> = {
  account: "Account",
  industry: "Industry",
  status: "Stage or status",
  category: "Product category",
};
const CHART_TYPES: ComponentType[] = ["bar", "column", "line", "donut", "funnel"];
const newId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

type Draft = Omit<DashComponent, "id"> & { id: string | null };

function ComponentForm({
  draft,
  reports,
  onChange,
}: {
  draft: Draft;
  reports: ReportItem[];
  onChange: (d: Draft) => void;
}) {
  const rep = reports.find((r) => r.id === draft.reportId);
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });
  const types: ComponentType[] = rep?.grouped
    ? ["metric", "gauge", ...CHART_TYPES, "table"]
    : ["metric", "gauge", "table"];
  const pickReport = (id: string) => {
    const r = reports.find((x) => x.id === id)!;
    set({
      reportId: id,
      measure: 0,
      type: r.grouped
        ? (CHART_TYPES as string[]).includes(r.chart)
          ? (r.chart as ComponentType)
          : "bar"
        : "metric",
      title: draft.title && draft.title !== "New component" ? draft.title : r.name,
    });
  };
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field id="dc-title" label="Title" className="sm:col-span-2">
        {(p) => (
          <Input
            {...p}
            value={draft.title}
            maxLength={60}
            onChange={(e) => set({ title: e.target.value })}
          />
        )}
      </Field>
      <Field
        id="dc-report"
        label="Report"
        className="sm:col-span-2"
        hint="The component shows this report's result. Build more under Reports."
      >
        {(p) => (
          <Select {...p} value={draft.reportId} onChange={(e) => pickReport(e.target.value)}>
            {["My reports", "Standard reports"].map((g) => (
              <optgroup key={g} label={g}>
                {reports
                  .filter((r) => r.standard === (g === "Standard reports"))
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} ({r.sourceLabel})
                    </option>
                  ))}
              </optgroup>
            ))}
          </Select>
        )}
      </Field>
      <Field id="dc-type" label="Show as">
        {(p) => (
          <Select
            {...p}
            value={draft.type}
            onChange={(e) => set({ type: e.target.value as ComponentType })}
          >
            {types.map((t) => (
              <option key={t} value={t}>
                {COMPONENT_TYPES[t]}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field id="dc-measure" label="Measure">
        {(p) => (
          <Select
            {...p}
            value={draft.measure}
            onChange={(e) => set({ measure: Number(e.target.value) })}
          >
            {(rep?.measures ?? ["Record count"]).map((m, i) => (
              <option key={i} value={i}>
                {m}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field id="dc-width" label="Width">
        {(p) => (
          <Select
            {...p}
            value={draft.width}
            onChange={(e) => set({ width: Number(e.target.value) as DashComponent["width"] })}
          >
            <option value={1}>Tile (1 of 4)</option>
            <option value={2}>Half</option>
            <option value={3}>Three quarters</option>
            <option value={4}>Full width</option>
          </Select>
        )}
      </Field>
      {draft.type === "gauge" ? (
        <Field
          id="dc-goal"
          label="Full scale"
          hint="Dollars, percent or a count, to match the measure."
        >
          {(p) => (
            <Input
              {...p}
              type="number"
              min={1}
              value={draft.goal ?? ""}
              onChange={(e) => set({ goal: e.target.value === "" ? null : Number(e.target.value) })}
            />
          )}
        </Field>
      ) : null}
    </div>
  );
}

export function DashboardView({
  initialId,
  startEditing,
}: {
  initialId: string;
  startEditing: boolean;
}) {
  const router = useRouter();
  const id = initialId;
  const [list, setList] = useState<DashItem[]>([]);
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [range, setRange] = useState<Range>("all");
  const [mineOnly, setMineOnly] = useState(false);
  const [tick, setTick] = useState(0);
  const [res, setRes] = useState<{ key: string; data: RunResponse } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editMode, setEditMode] = useState(startEditing);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);

  const key = JSON.stringify([id, filters, range, mineOnly, tick]);
  useEffect(() => {
    let off = false;
    apiFetch<{ data: DashItem[] }>("/api/v1/dashboards")
      .then((r) => !off && setList(r.data))
      .catch(() => undefined);
    apiFetch<{ data: ReportItem[] }>("/api/v1/reports")
      .then((r) => !off && setReports(r.data))
      .catch(() => undefined);
    return () => {
      off = true;
    };
  }, [tick]);
  useEffect(() => {
    let off = false;
    apiFetch<RunResponse>(`/api/v1/dashboards/${id}/run`, {
      method: "POST",
      body: { filters, range, scope: mineOnly ? "mine" : "all" },
    })
      .then((r) => !off && (setRes({ key, data: r }), setError(null)))
      .catch(
        (e: unknown) =>
          !off && setError(e instanceof Error ? e.message : "Could not load the dashboard"),
      );
    return () => {
      off = true;
    };
    // `key` already encodes every input of the run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const data = res?.data ?? null;
  const loading = !res || res.key !== key;
  const dash = data?.dashboard ?? null;
  const runs = useMemo(() => new Map((data?.components ?? []).map((c) => [c.id, c])), [data]);
  const refresh = () => setTick((t) => t + 1);

  async function save(patch: Partial<DashboardDef>) {
    setBusy(true);
    try {
      await apiFetch(`/api/v1/dashboards/${id}`, { method: "PATCH", body: patch });
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }
  async function create(
    base: Pick<DashboardDef, "name" | "description" | "filters" | "components">,
  ) {
    setBusy(true);
    try {
      const made = await apiFetch<{ id: string }>("/api/v1/dashboards", {
        method: "POST",
        body: base,
      });
      router.push(`/quote-to-cash?d=${made.id}&edit=1`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create the dashboard");
      setBusy(false);
    }
  }
  async function remove() {
    if (!window.confirm(`Delete the dashboard "${dash?.name}"? Its reports are kept.`)) return;
    setBusy(true);
    try {
      await apiFetch(`/api/v1/dashboards/${id}`, { method: "DELETE" });
      router.push("/quote-to-cash");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete");
      setBusy(false);
    }
  }

  const comps = dash?.components ?? [];
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= comps.length) return;
    const next = [...comps];
    [next[i], next[j]] = [next[j]!, next[i]!];
    void save({ components: next });
  };
  const commit = () => {
    if (!draft) return;
    const c: DashComponent = {
      ...draft,
      id: draft.id ?? newId(),
      title: draft.title.trim() || "Untitled",
    };
    void save({ components: draft.id ? comps.map((x) => (x.id === c.id ? c : x)) : [...comps, c] });
    setDraft(null);
  };

  function exportXlsx() {
    if (!data) return;
    const sheets: Sheet[] = [
      {
        name: "Summary",
        header: true,
        widths: [36, 28, 22],
        rows: [
          ["Component", "Report", "Value"],
          ...data.components.flatMap((c, i) => {
            const comp = data.dashboard.components[i]!;
            if (!c.result || (comp.type !== "metric" && comp.type !== "gauge")) return [];
            const m = c.result.measures[Math.min(comp.measure, c.result.measures.length - 1)]!;
            return [
              [
                comp.title,
                c.report?.name ?? "",
                toCell(
                  m.kind,
                  c.result.total.values[Math.min(comp.measure, c.result.measures.length - 1)],
                ),
              ],
            ];
          }),
        ],
      },
      ...data.components.flatMap((c, i) => {
        const comp = data.dashboard.components[i]!;
        return c.result && comp.type !== "metric" && comp.type !== "gauge"
          ? [resultSheet(comp.title, c.result)]
          : [];
      }),
    ];
    const bytes = buildXlsx(sheets);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: XLSX_MIME }));
    a.download = "quote-to-cash-dashboard.xlsx";
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const noData =
    data &&
    comps.length > 0 &&
    data.components.every((c) => !c.result || c.result.total.count === 0);
  const mine = dash ? !dash.standard : false;
  const editing = editMode && mine;

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <label htmlFor="dash-pick" className="sr-only">
              Dashboard
            </label>
            <select
              id="dash-pick"
              value={id}
              onChange={(e) => router.push(`/quote-to-cash?d=${e.target.value}`)}
              className="h-9 w-64 max-w-full rounded-lg border border-border bg-card px-3 text-sm font-medium"
            >
              {list.some((d) => !d.standard) ? (
                <optgroup label="My dashboards">
                  {list
                    .filter((d) => !d.standard)
                    .map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                </optgroup>
              ) : null}
              <optgroup label="Standard dashboards">
                {list
                  .filter((d) => d.standard)
                  .map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
              </optgroup>
            </select>
          </div>
          {/* Two lines are reserved on phones and one on wider screens, so the buttons below do not move when it loads. */}
          <p className="mt-2 min-h-10 text-sm text-muted-foreground sm:min-h-5">
            {dash?.description}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/quote-to-cash/reports"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            <BarChart3 aria-hidden className="size-4" /> Reports
          </Link>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void create({
                name: "New dashboard",
                description: "",
                filters: ["industry"],
                components: [],
              })
            }
            disabled={busy}
          >
            <Plus aria-hidden className="size-4" /> New dashboard
          </Button>
          {dash?.standard ? (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() =>
                void create({
                  name: `${dash.name} (copy)`.slice(0, 60),
                  description: dash.description,
                  filters: dash.filters,
                  components: dash.components,
                })
              }
            >
              <Copy aria-hidden className="size-4" /> Customize
            </Button>
          ) : (
            <Button
              size="sm"
              variant={editing ? "default" : "outline"}
              aria-pressed={editing}
              onClick={() => setEditMode((v) => !v)}
            >
              <Settings2 aria-hidden className="size-4" /> {editing ? "Done" : "Customize"}
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={exportXlsx} disabled={!data}>
            <Download aria-hidden className="size-4" /> Export to Excel
          </Button>
        </div>
      </div>

      {editing && dash ? (
        <div
          className="mt-4 grid gap-3 rounded-2xl border border-border bg-card p-4 sm:grid-cols-2"
          data-testid="dashboard-editor"
        >
          <Field id="dd-name" label="Dashboard name">
            {(p) => (
              <Input
                {...p}
                key={dash.name}
                defaultValue={dash.name}
                maxLength={60}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  if (v && v !== dash.name) void save({ name: v });
                }}
              />
            )}
          </Field>
          <Field id="dd-desc" label="Description">
            {(p) => (
              <Input
                {...p}
                key={dash.description}
                defaultValue={dash.description}
                maxLength={200}
                onBlur={(e) =>
                  e.target.value.trim() !== dash.description &&
                  void save({ description: e.target.value.trim() })
                }
              />
            )}
          </Field>
          <fieldset className="sm:col-span-2">
            <legend className="text-sm font-medium">Dashboard filters</legend>
            <p className="text-xs text-muted-foreground">
              Visitors can narrow every component that has the field.
            </p>
            <div className="mt-1 flex flex-wrap gap-4">
              {Object.entries(FILTER_LABEL).map(([f, label]) => (
                <label key={f} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={dash.filters.includes(f)}
                    onChange={(e) =>
                      void save({
                        filters: e.target.checked
                          ? [...dash.filters, f].slice(0, 3)
                          : dash.filters.filter((x) => x !== f),
                      })
                    }
                  />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const r = reports[0];
                if (r)
                  setDraft({
                    id: null,
                    title: "New component",
                    reportId: r.id,
                    type: r.grouped ? "bar" : "metric",
                    measure: 0,
                    width: 2,
                    goal: null,
                  });
              }}
            >
              <Plus aria-hidden className="size-4" /> Add component
            </Button>
            <Button size="sm" variant="outline" onClick={() => void remove()}>
              <Trash2 aria-hidden className="size-4" /> Delete dashboard
            </Button>
          </div>
        </div>
      ) : null}

      {/* Above the filters, so the filters and cards arriving with the run do not push it around. */}
      <ObligationsGlance />

      {dash && !editing ? (
        <div
          className="mt-4 flex flex-wrap items-end gap-3"
          role="group"
          aria-label="Dashboard filters"
        >
          {dash.filters
            .filter((f) => (data?.options[f]?.length ?? 0) > 0)
            .map((f) => (
              <div key={f} className="flex flex-col gap-1">
                <label htmlFor={`df-${f}`} className="text-xs font-medium text-muted-foreground">
                  {FILTER_LABEL[f] ?? f}
                </label>
                <select
                  id={`df-${f}`}
                  value={filters[f] ?? ""}
                  onChange={(e) => setFilters((cur) => ({ ...cur, [f]: e.target.value }))}
                  className="h-9 max-w-[14rem] rounded-lg border border-border bg-card px-2 text-sm"
                >
                  <option value="">All</option>
                  {data!.options[f]!.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          <div className="flex flex-col gap-1">
            <label htmlFor="df-range" className="text-xs font-medium text-muted-foreground">
              Date range
            </label>
            <select
              id="df-range"
              value={range}
              onChange={(e) => setRange(e.target.value as Range)}
              className="h-9 rounded-lg border border-border bg-card px-2 text-sm"
            >
              <option value="all">As each report is set</option>
              {Object.entries(RANGES)
                .filter(([k]) => k !== "all")
                .map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="df-scope" className="text-xs font-medium text-muted-foreground">
              Records
            </label>
            <select
              id="df-scope"
              value={mineOnly ? "mine" : "all"}
              onChange={(e) => setMineOnly(e.target.value === "mine")}
              className="h-9 rounded-lg border border-border bg-card px-2 text-sm"
            >
              <option value="all">All records</option>
              <option value="mine">My records</option>
            </select>
          </div>
          {Object.values(filters).some(Boolean) || range !== "all" || mineOnly ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => (setFilters({}), setRange("all"), setMineOnly(false))}
            >
              Clear filters
            </Button>
          ) : null}
          <div className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
            <span data-testid="as-of" aria-live="polite">
              {loading
                ? "Refreshing…"
                : `As of ${new Date(data!.asOf).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`}
            </span>
            <Button
              size="sm"
              variant="outline"
              onClick={refresh}
              aria-label="Refresh the dashboard"
            >
              <RefreshCw aria-hidden className={loading ? "size-4 animate-spin" : "size-4"} />{" "}
              Refresh
            </Button>
          </div>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="mt-3 text-danger">
          {error}
        </p>
      ) : null}
      {!data && !error ? (
        // A screen tall, so the footer stays below the fold until the cards replace it.
        <p role="status" className="mt-3 min-h-screen text-muted-foreground">
          Loading the overview…
        </p>
      ) : null}
      {noData ? (
        <div className="mt-3" data-testid="dashboard-empty">
          <LoadExamples lead="There is no data yet, so every report here is empty." />
        </div>
      ) : null}

      {data ? (
        <div
          className={`mt-4 grid grid-cols-2 gap-3 transition-opacity lg:grid-cols-4 ${loading ? "opacity-60" : ""}`}
          data-testid="dashboard-grid"
        >
          {comps.map((c, i) => (
            <DashCard
              key={c.id}
              comp={c}
              run={runs.get(c.id)}
              chrome={
                editing ? (
                  <span className="flex shrink-0 gap-0.5">
                    <Button
                      size="sm"
                      className="px-2"
                      variant="ghost"
                      aria-label={`Move ${c.title} earlier`}
                      disabled={i === 0 || busy}
                      onClick={() => move(i, -1)}
                    >
                      <ArrowLeft aria-hidden className="size-4" />
                    </Button>
                    <Button
                      size="sm"
                      className="px-2"
                      variant="ghost"
                      aria-label={`Move ${c.title} later`}
                      disabled={i === comps.length - 1 || busy}
                      onClick={() => move(i, 1)}
                    >
                      <ArrowRight aria-hidden className="size-4" />
                    </Button>
                    <Button
                      size="sm"
                      className="px-2"
                      variant="ghost"
                      aria-label={`Edit ${c.title}`}
                      onClick={() => setDraft({ ...c })}
                    >
                      <Pencil aria-hidden className="size-4" />
                    </Button>
                    <Button
                      size="sm"
                      className="px-2"
                      variant="ghost"
                      aria-label={`Remove ${c.title}`}
                      disabled={busy}
                      onClick={() => void save({ components: comps.filter((x) => x.id !== c.id) })}
                    >
                      <Trash2 aria-hidden className="size-4" />
                    </Button>
                  </span>
                ) : null
              }
            />
          ))}
        </div>
      ) : null}
      {data && comps.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">
          This dashboard is empty. Choose Customize, then Add component.
        </p>
      ) : null}

      <Dialog
        open={Boolean(draft)}
        onClose={() => setDraft(null)}
        title={draft?.id ? "Edit component" : "Add component"}
      >
        {draft ? (
          <>
            <ComponentForm draft={draft} reports={reports} onChange={setDraft} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setDraft(null)}>
                Cancel
              </Button>
              <Button onClick={commit}>{draft.id ? "Save component" : "Add component"}</Button>
            </div>
          </>
        ) : null}
      </Dialog>
    </>
  );
}
