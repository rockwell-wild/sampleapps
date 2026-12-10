"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Download, LayoutDashboard, Plus, Save, SaveAll, Trash2, X } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { SortableList } from "@/components/ui/sortable-list";
import { apiFetch } from "@/lib/api/client";
import { downloadCsv } from "@/lib/download";
import { DEFAULT_COLUMNS } from "@/lib/reports/catalog";
import { drillFilters } from "@/lib/reports/engine";
import { resultCsv, resultSheet } from "@/lib/reports/export";
import {
  CHARTS,
  FORMATS,
  FUNCS,
  MAX_COLUMNS,
  MAX_FILTERS,
  MAX_MEASURES,
  OPS_BY_KIND,
  RANGES,
  type Bucket,
  type Chart,
  type FieldMeta,
  type Format,
  type Measure,
  type Range,
  type ReportDef,
  type ReportResult,
} from "@/lib/reports/types";
import { validateReport } from "@/lib/reports/validate";
import { buildXlsx, XLSX_MIME } from "@/lib/xlsx";
import { SaveAsDialog, PinDialog } from "./report-dialogs";
import {
  blank,
  fixBucket,
  groupable,
  summable,
  toDef,
  type Loaded,
  type Source,
} from "./report-draft";
import { FilterRow, GroupPicker, Section } from "./report-fields";
import { ResultsPane } from "./results-pane";

export function ReportBuilder({
  id,
  source,
  drill,
}: {
  id: string;
  source: string | null;
  drill: string | null;
}) {
  const router = useRouter();
  const isNew = id === "new";
  const [sources, setSources] = useState<Source[] | null>(null);
  const [def, setDef] = useState<ReportDef | null>(null);
  const [saved, setSaved] = useState<string>("");
  const [standard, setStandard] = useState(false);
  const [result, setResult] = useState<{ key: string; r: ReportResult; at: string } | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [drillKey, setDrillKey] = useState<string | null>(drill);
  const [mineOnly, setMineOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"saveas" | "pin" | null>(null);

  useEffect(() => {
    let off = false;
    apiFetch<{ data: Source[] }>("/api/v1/reports/sources")
      .then((s) => {
        if (off) return;
        setSources(s.data);
        if (isNew) {
          const meta = s.data.find((x) => x.id === source) ?? s.data[0]!;
          setDef(blank(meta));
          setSaved("");
          return;
        }
        return apiFetch<Loaded>(`/api/v1/reports/${id}`).then((r) => {
          if (off) return;
          setDef(toDef(r));
          setSaved(JSON.stringify(toDef(r)));
          setStandard(Boolean(r.standard));
        });
      })
      .catch(
        (e: unknown) =>
          !off && setLoadError(e instanceof Error ? e.message : "Could not load the report"),
      );
    return () => {
      off = true;
    };
  }, [id, isNew, source]);

  const src = useMemo(
    () => sources?.find((s) => s.id === def?.source) ?? null,
    [sources, def?.source],
  );
  const problem = def && src ? validateReport(def, src) : null;
  const drillList = useMemo(
    () => (def && src && drillKey ? drillFilters(def, drillKey, src) : []),
    [def, src, drillKey],
  );
  const runKey = JSON.stringify([def, drillList, mineOnly]);

  useEffect(() => {
    if (!def || problem) return;
    let off = false;
    const t = setTimeout(() => {
      apiFetch<{ result: ReportResult; asOf: string }>("/api/v1/reports/run", {
        method: "POST",
        body: { report: def, drill: drillList, scope: mineOnly ? "mine" : "all" },
      })
        .then(
          (r) => !off && (setResult({ key: runKey, r: r.result, at: r.asOf }), setRunError(null)),
        )
        .catch(
          (e: unknown) =>
            !off && setRunError(e instanceof Error ? e.message : "Could not run the report"),
        );
    }, 250);
    return () => {
      off = true;
      clearTimeout(t);
    };
    // runKey encodes def and drill.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runKey, problem]);

  if (loadError)
    return (
      <p role="alert" className="text-danger">
        {loadError}
      </p>
    );
  if (!def || !src || !sources)
    return (
      <p role="status" className="text-muted-foreground">
        Loading…
      </p>
    );

  const set = (patch: Partial<ReportDef>) => setDef({ ...def, ...patch });
  const dirty = isNew || JSON.stringify(def) !== saved;
  const fields = src.fields;
  const fieldLabel = (fid: string) => fields.find((f) => f.id === fid)?.label ?? fid;
  const grouped = def.format !== "tabular";
  const shown = result && result.key === runKey ? result : null;
  const columns = def.columns.length ? def.columns : (DEFAULT_COLUMNS[def.source] ?? []);

  const setFormat = (format: Format) => {
    const first = fields.find(groupable) ?? fields[0]!;
    const groups =
      format === "tabular"
        ? def.groups
        : def.groups.length
          ? def.groups
          : [{ field: first.id, bucket: first.kind === "date" ? ("month" as Bucket) : undefined }];
    const colGroup =
      format === "matrix"
        ? (def.colGroup ?? {
            field: (fields.find((f) => groupable(f) && f.id !== groups[0]?.field) ?? first).id,
            bucket: "month" as Bucket,
          })
        : null;
    set({
      format,
      groups,
      colGroup: format === "matrix" ? fixBucket(colGroup!, fields) : null,
      sort: null,
    });
  };

  async function saveNew(name: string) {
    setBusy(true);
    try {
      const made = await apiFetch<{ id: string }>("/api/v1/reports", {
        method: "POST",
        body: { ...def, name },
      });
      router.push(`/quote-to-cash/reports/${made.id}`);
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Could not save");
      setBusy(false);
    }
  }
  async function saveExisting() {
    setBusy(true);
    try {
      await apiFetch(`/api/v1/reports/${id}`, { method: "PATCH", body: def });
      setSaved(JSON.stringify(def));
      setNote("Saved.");
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (
      !window.confirm(
        `Delete the report "${def!.name}"? Dashboards that use it will show a notice.`,
      )
    )
      return;
    setBusy(true);
    try {
      await apiFetch(`/api/v1/reports/${id}`, { method: "DELETE" });
      router.push("/quote-to-cash/reports");
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Could not delete");
      setBusy(false);
    }
  }
  const groupLabel = def.groups[0] ? fieldLabel(def.groups[0].field) : "Group";
  function exportCsv() {
    if (!shown) return;
    const { header, rows } = resultCsv(shown.r, groupLabel);
    downloadCsv(def!.name, header, rows);
  }
  function exportXlsx() {
    if (!shown) return;
    const bytes = buildXlsx([resultSheet(def!.name.slice(0, 31), shown.r, groupLabel)]);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: XLSX_MIME }));
    a.download = `${def!.name}.xlsx`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <>
      <Breadcrumbs
        items={[
          { label: "Quote-to-Cash" },
          { label: "Reports", href: "/quote-to-cash/reports" },
          { label: isNew ? "New report" : def.name },
        ]}
      />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="sr-only">{def.name}</h1>
          <label htmlFor="rb-name" className="sr-only">
            Report name
          </label>
          <input
            id="rb-name"
            value={def.name}
            maxLength={80}
            onChange={(e) => set({ name: e.target.value })}
            className="w-full max-w-xl rounded-lg border border-transparent bg-transparent px-2 py-1 text-2xl font-semibold tracking-tight hover:border-border focus:border-border"
          />
          <p className="px-2 text-sm text-muted-foreground">
            {src.label} report{standard ? ", standard" : ""}
            {dirty && !isNew ? ", unsaved changes" : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {isNew || standard ? null : (
            <Button
              onClick={() => void saveExisting()}
              disabled={busy || !dirty || Boolean(problem)}
              data-testid="save-report"
            >
              <Save aria-hidden className="size-4" /> Save
            </Button>
          )}
          {isNew ? (
            <Button
              onClick={() => setDialog("saveas")}
              disabled={busy || Boolean(problem)}
              data-testid="save-report"
            >
              <Save aria-hidden className="size-4" /> Save
            </Button>
          ) : (
            <Button
              variant="outline"
              onClick={() => setDialog("saveas")}
              disabled={busy || Boolean(problem)}
            >
              <SaveAll aria-hidden className="size-4" /> Save as
            </Button>
          )}
          <Button
            variant="outline"
            onClick={() => setDialog("pin")}
            disabled={isNew || dirty || Boolean(problem)}
            title={isNew || dirty ? "Save the report first" : undefined}
          >
            <LayoutDashboard aria-hidden className="size-4" /> Add to dashboard
          </Button>
          <Button variant="outline" onClick={exportCsv} disabled={!shown}>
            <Download aria-hidden className="size-4" /> CSV
          </Button>
          <Button variant="outline" onClick={exportXlsx} disabled={!shown}>
            <Download aria-hidden className="size-4" /> Excel
          </Button>
          {isNew || standard ? null : (
            <Button variant="outline" onClick={() => void remove()} disabled={busy}>
              <Trash2 aria-hidden className="size-4" /> Delete
            </Button>
          )}
        </div>
      </div>
      {note ? (
        <p role="status" className="mt-2 text-sm" data-testid="report-note">
          {note}
        </p>
      ) : null}
      {standard ? (
        <p className="mt-2 rounded-xl bg-muted px-3 py-2 text-sm">
          This is a standard report. You can change it to explore, then use Save as to keep your
          version.
        </p>
      ) : null}

      <div className="mt-4 grid gap-4 lg:grid-cols-[22rem_minmax(0,1fr)]">
        <div
          className="grid content-start gap-4 rounded-2xl border border-border bg-card p-4 lg:max-h-[calc(100vh-9rem)] lg:overflow-y-auto"
          data-testid="report-config"
        >
          <Section title="Format">
            <fieldset>
              <legend className="sr-only">Report format</legend>
              <div className="inline-flex overflow-hidden rounded-lg border border-border">
                {(Object.entries(FORMATS) as [Format, string][]).map(([k, v]) => (
                  <label
                    key={k}
                    className={`cursor-pointer px-3 py-1.5 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--ring)] ${def.format === k ? "bg-primary text-primary-foreground" : "bg-card"}`}
                  >
                    <input
                      type="radio"
                      name="format"
                      className="sr-only"
                      checked={def.format === k}
                      onChange={() => setFormat(k)}
                    />
                    {v}
                  </label>
                ))}
              </div>
            </fieldset>
          </Section>

          <Section title="Filters">
            <div className="grid grid-cols-2 gap-2">
              <Field id="rb-datefield" label="Date field">
                {(p) => (
                  <Select
                    {...p}
                    value={def.dateField ?? ""}
                    onChange={(e) => set({ dateField: e.target.value || null })}
                  >
                    <option value="">(none)</option>
                    {fields
                      .filter((f) => f.kind === "date")
                      .map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.label}
                        </option>
                      ))}
                  </Select>
                )}
              </Field>
              <Field id="rb-range" label="Range">
                {(p) => (
                  <Select
                    {...p}
                    value={def.range}
                    disabled={!def.dateField}
                    onChange={(e) => set({ range: e.target.value as Range })}
                  >
                    {Object.entries(RANGES).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </div>
            <ul className="grid gap-2" aria-label="Filters">
              {def.filters.map((f, i) => (
                <FilterRow
                  key={i}
                  i={i}
                  f={f}
                  src={src}
                  onChange={(nf) => set({ filters: def.filters.map((x, j) => (j === i ? nf : x)) })}
                  onRemove={() => set({ filters: def.filters.filter((_, j) => j !== i) })}
                />
              ))}
            </ul>
            {def.filters.length > 1 ? (
              <Field id="rb-logic" label="Match">
                {(p) => (
                  <Select
                    {...p}
                    value={def.logic}
                    onChange={(e) => set({ logic: e.target.value as "all" | "any" })}
                  >
                    <option value="all">All filters</option>
                    <option value="any">Any filter</option>
                  </Select>
                )}
              </Field>
            ) : null}
            <Button
              variant="outline"
              size="sm"
              disabled={def.filters.length >= MAX_FILTERS}
              onClick={() =>
                set({
                  filters: [
                    ...def.filters,
                    { field: fields[0]!.id, op: OPS_BY_KIND[fields[0]!.kind][0]!, value: "" },
                  ],
                })
              }
            >
              <Plus aria-hidden className="size-4" /> Add filter
            </Button>
          </Section>

          {grouped ? (
            <Section title="Grouping">
              <GroupPicker
                id="rb-g1"
                label="Group rows by"
                fields={fields}
                value={def.groups[0] ?? null}
                onChange={(g) => set({ groups: g ? [g, ...def.groups.slice(1)] : [] })}
              />
              {def.format === "summary" ? (
                <GroupPicker
                  id="rb-g2"
                  label="Then by"
                  optional
                  fields={fields}
                  value={def.groups[1] ?? null}
                  onChange={(g) =>
                    set({ groups: g ? [def.groups[0]!, g] : def.groups.slice(0, 1) })
                  }
                />
              ) : (
                <GroupPicker
                  id="rb-gc"
                  label="Group columns by"
                  fields={fields}
                  value={def.colGroup}
                  onChange={(g) => set({ colGroup: g })}
                />
              )}
            </Section>
          ) : null}

          {grouped ? (
            <Section title="Measures">
              <ul className="grid gap-2" aria-label="Measures">
                {def.measures.map((m, i) => (
                  <li key={i} className="grid grid-cols-[1fr_auto] gap-2">
                    <div className="grid gap-2">
                      <Select
                        aria-label={`Measure ${i + 1} function`}
                        value={m.fn}
                        onChange={(e) => {
                          const fn = e.target.value as Measure["fn"];
                          const f = summable(
                            fields.find((x) => x.id === m.field) ?? ({} as FieldMeta),
                          )
                            ? m.field
                            : fields.find(summable)?.id;
                          set({
                            measures: def.measures.map((x, j) =>
                              j === i
                                ? fn === "count" || fn === "wdisc" || fn === "wmargin"
                                  ? { fn }
                                  : { fn, field: f }
                                : x,
                            ),
                          });
                        }}
                      >
                        {(Object.entries(FUNCS) as [Measure["fn"], string][])
                          .filter(
                            ([k]) => (k !== "wdisc" && k !== "wmargin") || src.formulas.includes(k),
                          )
                          .filter(
                            ([k]) =>
                              k === "count" ||
                              k === "wdisc" ||
                              k === "wmargin" ||
                              fields.some(summable),
                          )
                          .map(([k, v]) => (
                            <option key={k} value={k}>
                              {v}
                            </option>
                          ))}
                      </Select>
                      {m.fn === "sum" || m.fn === "avg" || m.fn === "min" || m.fn === "max" ? (
                        <Select
                          aria-label={`Measure ${i + 1} field`}
                          value={m.field ?? ""}
                          onChange={(e) =>
                            set({
                              measures: def.measures.map((x, j) =>
                                j === i ? { ...x, field: e.target.value } : x,
                              ),
                            })
                          }
                        >
                          {fields
                            .filter(summable)
                            .filter((f) => f.kind !== "percent" || m.fn !== "sum")
                            .map((f) => (
                              <option key={f.id} value={f.id}>
                                {f.label}
                              </option>
                            ))}
                        </Select>
                      ) : null}
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="px-2 self-start"
                      aria-label={`Remove measure ${i + 1}`}
                      disabled={def.measures.length < 2}
                      onClick={() => set({ measures: def.measures.filter((_, j) => j !== i) })}
                    >
                      <X aria-hidden className="size-4" />
                    </Button>
                  </li>
                ))}
              </ul>
              <Button
                variant="outline"
                size="sm"
                disabled={def.measures.length >= MAX_MEASURES}
                onClick={() => set({ measures: [...def.measures, { fn: "count" }] })}
              >
                <Plus aria-hidden className="size-4" /> Add measure
              </Button>
            </Section>
          ) : null}

          {def.format !== "matrix" ? (
            <Section title={def.format === "summary" ? "Detail columns" : "Columns"}>
              {def.format === "summary" ? (
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={def.detail}
                    onChange={(e) => set({ detail: e.target.checked })}
                  />
                  Show records under each group
                </label>
              ) : null}
              {def.format === "tabular" || def.detail ? (
                <>
                  <SortableList
                    items={columns}
                    getKey={(c) => c}
                    getLabel={fieldLabel}
                    onReorder={(next) => set({ columns: next })}
                    label="Columns"
                  >
                    {(c) => (
                      <span className="flex items-center justify-between gap-2 text-sm">
                        {fieldLabel(c)}
                        <button
                          type="button"
                          className="text-muted-foreground hover:text-foreground"
                          aria-label={`Remove column ${fieldLabel(c)}`}
                          onClick={() => set({ columns: columns.filter((x) => x !== c) })}
                          disabled={columns.length < 2}
                        >
                          <X aria-hidden className="size-4" />
                        </button>
                      </span>
                    )}
                  </SortableList>
                  <Field id="rb-addcol" label="Add a column">
                    {(p) => (
                      <Select
                        {...p}
                        value=""
                        disabled={columns.length >= MAX_COLUMNS}
                        onChange={(e) =>
                          e.target.value && set({ columns: [...columns, e.target.value] })
                        }
                      >
                        <option value="">Choose a field…</option>
                        {fields
                          .filter((f) => !columns.includes(f.id))
                          .map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.label}
                            </option>
                          ))}
                      </Select>
                    )}
                  </Field>
                </>
              ) : null}
            </Section>
          ) : null}

          <Section title="Sort and size">
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <Field id="rb-sort" label="Sort by">
                {(p) => (
                  <Select
                    {...p}
                    value={def.sort?.by ?? ""}
                    onChange={(e) =>
                      set({
                        sort: e.target.value
                          ? { by: e.target.value, dir: def.sort?.dir ?? "desc" }
                          : null,
                      })
                    }
                  >
                    <option value="">{grouped ? "Natural order" : "Source order"}</option>
                    {grouped ? (
                      <>
                        <option value="label">Group name</option>
                        {def.measures.map((_, i) => (
                          <option key={i} value={`m${i}`}>
                            Measure {i + 1}
                          </option>
                        ))}
                      </>
                    ) : (
                      fields.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.label}
                        </option>
                      ))
                    )}
                  </Select>
                )}
              </Field>
              <Field id="rb-dir" label="Order">
                {(p) => (
                  <Select
                    {...p}
                    value={def.sort?.dir ?? "desc"}
                    disabled={!def.sort}
                    onChange={(e) =>
                      set({
                        sort: def.sort
                          ? { ...def.sort, dir: e.target.value as "asc" | "desc" }
                          : null,
                      })
                    }
                  >
                    <option value="asc">Ascending</option>
                    <option value="desc">Descending</option>
                  </Select>
                )}
              </Field>
            </div>
            <Field id="rb-limit" label={grouped ? "Most groups shown" : "Most rows shown"}>
              {(p) => (
                <Input
                  {...p}
                  type="number"
                  min={1}
                  max={200}
                  value={def.limit}
                  onChange={(e) =>
                    set({ limit: Math.max(1, Math.min(200, Number(e.target.value) || 1)) })
                  }
                />
              )}
            </Field>
          </Section>

          {grouped ? (
            <Section title="Chart">
              <div className="grid grid-cols-2 gap-2">
                <Field id="rb-chart" label="Chart type">
                  {(p) => (
                    <Select
                      {...p}
                      value={def.chart.type}
                      onChange={(e) =>
                        set({ chart: { ...def.chart, type: e.target.value as Chart } })
                      }
                    >
                      {Object.entries(CHARTS).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                {def.measures.length > 1 && def.format !== "matrix" ? (
                  <Field id="rb-chartm" label="Plots">
                    {(p) => (
                      <Select
                        {...p}
                        value={def.chart.measure}
                        onChange={(e) =>
                          set({ chart: { ...def.chart, measure: Number(e.target.value) } })
                        }
                      >
                        {def.measures.map((_, i) => (
                          <option key={i} value={i}>
                            Measure {i + 1}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                ) : null}
              </div>
            </Section>
          ) : null}
        </div>

        <ResultsPane
          def={def}
          fields={fields}
          problem={problem}
          runError={runError}
          drilling={drillList.length > 0}
          drillKey={drillKey}
          onClearDrill={() => setDrillKey(null)}
          onDrill={(k) => setDrillKey(k)}
          shown={shown}
          mineOnly={mineOnly}
          onMineOnly={setMineOnly}
          groupLabel={groupLabel}
        />
      </div>

      <SaveAsDialog
        open={dialog === "saveas"}
        initial={isNew ? def.name : `${def.name} (copy)`.slice(0, 80)}
        onClose={() => setDialog(null)}
        onSave={(n) => (setDialog(null), void saveNew(n))}
      />
      <PinDialog open={dialog === "pin"} reportId={id} def={def} onClose={() => setDialog(null)} />
    </>
  );
}
