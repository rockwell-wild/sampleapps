import "server-only";
import { z } from "zod";
import { ApiError, notFound } from "@/lib/api/errors";
import { defineEndpoint, json, type HandlerCtx } from "@/lib/api/endpoint";
import {
  report,
  reportList,
  reportRun,
  reportSourceList,
  savedReport,
} from "@/lib/api/responses/insight";
import { ok } from "@/lib/api/responses/kit";
import {
  deleteRecord,
  getRecord,
  listRecords,
  newId,
  putRecord,
  expectRev,
  revField,
} from "@/lib/data/records";
import { allSources, buildRows, sourceMeta } from "@/lib/reports/catalog";
import { measureMeta } from "@/lib/reports/engine";
import { runReport } from "@/lib/reports/engine";
import { actingUserName, need, loadAccess } from "@/lib/access/enforce";
import { sourceResource } from "@/lib/access/model";
import { loadReportData } from "@/lib/reports/load";
import { STANDARD_REPORTS, isStandardId } from "@/lib/reports/standard";
import {
  BUCKETS,
  CHARTS,
  FORMATS,
  FUNCS,
  MAX_COLUMNS,
  MAX_FILTERS,
  MAX_LIMIT,
  MAX_MEASURES,
  MAX_USER_REPORTS,
  OPS,
  RANGES,
  type Filter,
  type Op,
  type ReportDef,
  type SourceMeta,
  type StoredReport,
} from "@/lib/reports/types";
import { validateReport } from "@/lib/reports/validate";
import type { ObjectDef } from "@/lib/objects/types";

const now = () => new Date().toISOString();
const today = () => new Date().toISOString().slice(0, 10);
export const REPORT_ID = /^(?:std_[a-z_]{2,30}|rpt_[a-z0-9]{8})$/;

const keys = <T extends object>(o: T) =>
  Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const fieldId = z.string().min(1).max(60);
const group = z.strictObject({ field: fieldId, bucket: z.enum(keys(BUCKETS)).optional() });
export const filterSchema = z.strictObject({
  field: fieldId,
  op: z.enum(keys(OPS) as [Op, ...Op[]]),
  value: z.string().max(100),
  value2: z.string().max(100).optional(),
});
const body = {
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300),
  folder: z.string().trim().max(40),
  source: z.string().max(40),
  format: z.enum(keys(FORMATS)),
  columns: z.array(fieldId).max(MAX_COLUMNS),
  filters: z.array(filterSchema).max(MAX_FILTERS),
  logic: z.enum(["all", "any"]),
  dateField: fieldId.nullable(),
  range: z.enum(keys(RANGES)),
  groups: z.array(group).max(2),
  colGroup: group.nullable(),
  measures: z
    .array(z.strictObject({ fn: z.enum(keys(FUNCS)), field: fieldId.optional() }))
    .max(MAX_MEASURES),
  detail: z.boolean(),
  sort: z.strictObject({ by: z.string().max(60), dir: z.enum(["asc", "desc"]) }).nullable(),
  limit: z.number().int().min(1).max(MAX_LIMIT),
  chart: z.strictObject({ type: z.enum(keys(CHARTS)), measure: z.number().int().min(0).max(3) }),
};
export const reportSchema = z.strictObject(body);

async function objects(ctx: HandlerCtx) {
  return listRecords<ObjectDef>(ctx, "objdef");
}

/** The report for an id, standard (in code) or saved (this session). */
export async function findReport(
  ctx: HandlerCtx,
  id: string,
): Promise<(ReportDef & { id: string; standard: boolean }) | null> {
  if (isStandardId(id)) {
    const d = STANDARD_REPORTS[id];
    return d ? { ...d, id, standard: true } : null;
  }
  const r = await getRecord<StoredReport>(ctx, "report", id);
  return r ? { ...r, standard: false } : null;
}

function check(def: ReportDef, defs: ObjectDef[]): SourceMeta {
  const meta = sourceMeta(def.source, defs);
  const err = validateReport(def, meta);
  if (err) throw new ApiError(422, "invalid_report", err);
  return meta!;
}

export const reportSources = defineEndpoint({
  name: "reports.sources",
  method: "GET",
  path: "/api/v1/reports/sources",
  output: reportSourceList,
  async run(ctx) {
    const defs = await objects(ctx);
    const data = await loadReportData(ctx);
    const allowed = (await loadAccess(ctx)).permissions;
    const sources = allSources(defs)
      .filter((s) => allowed.has(`${sourceResource(s.id)}:read`))
      .map((s) => {
        const rows = buildRows(s.id, data);
        // Values the builder can offer as choices: text fields with a short, closed list.
        const options: Record<string, string[]> = {};
        for (const f of s.fields) {
          if (f.kind !== "text") continue;
          const vals = [
            ...new Set(
              rows
                .map((r) => r[f.id])
                .filter((v): v is string => typeof v === "string" && v !== ""),
            ),
          ];
          if (vals.length > 0 && vals.length <= 30) options[f.id] = vals.sort();
        }
        return { ...s, options, records: rows.length };
      });
    return json({ data: sources });
  },
});

export const listReports = defineEndpoint({
  name: "reports.list",
  method: "GET",
  path: "/api/v1/reports",
  output: reportList,
  async run(ctx) {
    const defs = await objects(ctx);
    const label = (s: string) => sourceMeta(s, defs)?.label ?? "Deleted object";
    const shape = (d: ReportDef) => {
      const fields = sourceMeta(d.source, defs)?.fields ?? [];
      const ms = d.measures.length ? d.measures : [{ fn: "count" as const }];
      return {
        measures: ms.map((m) => measureMeta(m, fields).label),
        grouped: d.format !== "tabular" && d.groups.length > 0,
        chart: d.chart.type,
      };
    };
    const std = Object.entries(STANDARD_REPORTS).map(([id, d]) => ({
      id,
      standard: true,
      name: d.name,
      description: d.description,
      folder: d.folder,
      source: d.source,
      sourceLabel: label(d.source),
      format: d.format,
      ...shape(d),
      updatedAt: null as string | null,
    }));
    const mine = (await listRecords<StoredReport>(ctx, "report")).map((r) => ({
      id: r.id,
      standard: false,
      name: r.name,
      description: r.description,
      folder: r.folder || "My reports",
      source: r.source,
      sourceLabel: label(r.source),
      format: r.format,
      ...shape(r),
      updatedAt: r.updatedAt as string | null,
    }));
    return json({ data: [...mine, ...std] });
  },
});

export const createReport = defineEndpoint({
  name: "reports.create",
  method: "POST",
  path: "/api/v1/reports",
  output: savedReport,
  input: reportSchema,
  async run(ctx, input) {
    if ((await listRecords<StoredReport>(ctx, "report")).length >= MAX_USER_REPORTS)
      throw new ApiError(409, "limit_reached", `At most ${MAX_USER_REPORTS} saved reports`);
    check(input, await objects(ctx));
    const t = now();
    const rec: StoredReport = { ...input, id: newId("rpt"), createdAt: t, updatedAt: t };
    await putRecord(ctx, "report", rec, true);
    return json({ ...rec, standard: false }, 201);
  },
});

export const getReport = defineEndpoint({
  name: "reports.get",
  method: "GET",
  path: "/api/v1/reports/:id",
  output: report,
  async run(ctx) {
    const r = await findReport(ctx, ctx.params.id!);
    if (!r) throw notFound("Report");
    return json(r);
  },
});

export const patchReport = defineEndpoint({
  name: "reports.patch",
  method: "PATCH",
  path: "/api/v1/reports/:id",
  output: savedReport,
  input: z.strictObject({
    ...(Object.fromEntries(Object.entries(body).map(([k, v]) => [k, v.optional()])) as {
      [K in keyof typeof body]: z.ZodOptional<(typeof body)[K]>;
    }),
    rev: revField,
  }),
  async run(ctx, { rev, ...input }) {
    const id = ctx.params.id!;
    if (isStandardId(id))
      throw new ApiError(
        409,
        "read_only",
        "Standard reports are read only. Save a copy to change it.",
      );
    const cur = await getRecord<StoredReport>(ctx, "report", id);
    if (!cur) throw notFound("Report");
    expectRev(ctx, "report", cur, rev);
    const next = { ...cur, ...input, updatedAt: now() } as StoredReport;
    check(next, await objects(ctx));
    await putRecord(ctx, "report", next, false);
    return json({ ...next, standard: false });
  },
});

export const deleteReport = defineEndpoint({
  name: "reports.delete",
  method: "DELETE",
  path: "/api/v1/reports/:id",
  output: ok,
  async run(ctx) {
    const id = ctx.params.id!;
    if (isStandardId(id))
      throw new ApiError(409, "read_only", "Standard reports cannot be deleted.");
    if (!(await getRecord<StoredReport>(ctx, "report", id))) throw notFound("Report");
    await deleteRecord(ctx, "report", id);
    return json({ ok: true });
  },
});

export const scopeSchema = z.enum(["all", "mine"]);
export type Scope = z.infer<typeof scopeSchema>;

/** "Mine" keeps the rows owned by the person being run as, for sources that have an owner. */
export async function scopeFilters(
  ctx: HandlerCtx,
  scope: Scope | undefined,
  hasOwner: boolean,
): Promise<Filter[]> {
  if (scope !== "mine" || !hasOwner) return [];
  return [{ field: "owner", op: "eq", value: await actingUserName(ctx) }];
}

async function runDef(
  ctx: HandlerCtx,
  def: ReportDef,
  extra?: Parameters<typeof runReport>[4],
  scope?: Scope,
) {
  const defs = await objects(ctx);
  const meta = check(def, defs);
  await need(ctx, `${sourceResource(def.source)}:read`);
  const data = await loadReportData(ctx);
  const mine = await scopeFilters(
    ctx,
    scope,
    meta.fields.some((x) => x.id === "owner"),
  );
  return runReport(def, meta, buildRows(def.source, data), today(), {
    ...extra,
    filters: [...(extra?.filters ?? []), ...mine],
  });
}

/** POST /api/v1/reports/run: run a report definition without saving it (the builder's preview). */
export const runAdHoc = defineEndpoint({
  name: "reports.run",
  method: "POST",
  path: "/api/v1/reports/run",
  output: reportRun,
  input: z.strictObject({
    report: reportSchema,
    drill: z.array(filterSchema).max(MAX_FILTERS).optional(),
    scope: scopeSchema.optional(),
  }),
  async run(ctx, input) {
    const result = await runDef(ctx, input.report, { filters: input.drill }, input.scope);
    return json({ result, asOf: now() });
  },
});

export const runSaved = defineEndpoint({
  name: "reports.run_saved",
  method: "GET",
  path: "/api/v1/reports/:id/run",
  output: reportRun,
  input: z.strictObject({ scope: scopeSchema.optional() }),
  async run(ctx, input) {
    const r = await findReport(ctx, ctx.params.id!);
    if (!r) throw notFound("Report");
    return json({ result: await runDef(ctx, r, undefined, input.scope), asOf: now() });
  },
});
