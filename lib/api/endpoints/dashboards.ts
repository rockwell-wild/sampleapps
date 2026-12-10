import "server-only";
import { z } from "zod";
import { ApiError, notFound } from "@/lib/api/errors";
import { defineEndpoint, json, type HandlerCtx } from "@/lib/api/endpoint";
import {
  dashboard,
  dashboardList,
  dashboardRun,
  savedDashboard,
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
import { loadAccess } from "@/lib/access/enforce";
import { sourceResource } from "@/lib/access/model";
import { buildRows, sourceMeta } from "@/lib/reports/catalog";
import { runReport } from "@/lib/reports/engine";
import { loadReportData } from "@/lib/reports/load";
import { STANDARD_DASHBOARDS, isStandardId } from "@/lib/reports/standard";
import {
  COMPONENT_TYPES,
  MAX_USER_DASHBOARDS,
  RANGES,
  type DashboardDef,
  type Filter,
  type ReportResult,
  type StoredDashboard,
} from "@/lib/reports/types";
import { validateDashboard } from "@/lib/reports/validate";
import type { ObjectDef } from "@/lib/objects/types";
import { REPORT_ID, findReport, scopeFilters, scopeSchema } from "@/lib/api/endpoints/reports";

const now = () => new Date().toISOString();
const MAX_COMPONENTS = 16;
const keys = <T extends object>(o: T) =>
  Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];

const component = z.strictObject({
  id: z.string().regex(/^[a-z0-9_]{1,40}$/),
  title: z.string().trim().min(1).max(60),
  reportId: z.string().regex(REPORT_ID),
  type: z.enum(keys(COMPONENT_TYPES)),
  measure: z.number().int().min(0).max(3),
  width: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  goal: z.number().positive().max(1e12).nullable(),
});
const body = {
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(200),
  filters: z.array(z.string().max(40)).max(3),
  components: z.array(component).max(MAX_COMPONENTS),
};

async function findDashboard(ctx: HandlerCtx, id: string) {
  if (isStandardId(id)) {
    const d = STANDARD_DASHBOARDS[id];
    return d ? { ...d, id, standard: true } : null;
  }
  const r = await getRecord<StoredDashboard>(ctx, "dashboard", id);
  return r ? { ...r, standard: false } : null;
}

async function reportIds(ctx: HandlerCtx): Promise<Set<string>> {
  return new Set(
    (await listRecords<{ id: string; createdAt: string }>(ctx, "report")).map((r) => r.id),
  );
}
async function checkDashboard(ctx: HandlerCtx, d: DashboardDef) {
  const mine = await reportIds(ctx);
  const err = validateDashboard(d, (id) => (isStandardId(id) ? true : mine.has(id)));
  if (err) throw new ApiError(422, "invalid_dashboard", err);
}

export const listDashboards = defineEndpoint({
  name: "dashboards.list",
  method: "GET",
  path: "/api/v1/dashboards",
  output: dashboardList,
  async run(ctx) {
    const mine = (await listRecords<StoredDashboard>(ctx, "dashboard")).map((d) => ({
      id: d.id,
      standard: false,
      name: d.name,
      description: d.description,
      components: d.components.length,
    }));
    const std = Object.entries(STANDARD_DASHBOARDS).map(([id, d]) => ({
      id,
      standard: true,
      name: d.name,
      description: d.description,
      components: d.components.length,
    }));
    return json({ data: [...std, ...mine] });
  },
});

export const createDashboard = defineEndpoint({
  name: "dashboards.create",
  method: "POST",
  path: "/api/v1/dashboards",
  output: savedDashboard,
  input: z.strictObject(body),
  async run(ctx, input) {
    if ((await listRecords<StoredDashboard>(ctx, "dashboard")).length >= MAX_USER_DASHBOARDS)
      throw new ApiError(409, "limit_reached", `At most ${MAX_USER_DASHBOARDS} saved dashboards`);
    await checkDashboard(ctx, input);
    const t = now();
    const rec: StoredDashboard = { ...input, id: newId("dsh"), createdAt: t, updatedAt: t };
    await putRecord(ctx, "dashboard", rec, true);
    return json({ ...rec, standard: false }, 201);
  },
});

export const getDashboard = defineEndpoint({
  name: "dashboards.get",
  method: "GET",
  path: "/api/v1/dashboards/:id",
  output: dashboard,
  async run(ctx) {
    const d = await findDashboard(ctx, ctx.params.id!);
    if (!d) throw notFound("Dashboard");
    return json(d);
  },
});

export const patchDashboard = defineEndpoint({
  name: "dashboards.patch",
  method: "PATCH",
  path: "/api/v1/dashboards/:id",
  output: savedDashboard,
  input: z.strictObject({
    name: body.name.optional(),
    description: body.description.optional(),
    filters: body.filters.optional(),
    components: body.components.optional(),
    rev: revField,
  }),
  async run(ctx, { rev, ...input }) {
    const id = ctx.params.id!;
    if (isStandardId(id))
      throw new ApiError(
        409,
        "read_only",
        "Standard dashboards are read only. Save a copy to change it.",
      );
    const cur = await getRecord<StoredDashboard>(ctx, "dashboard", id);
    if (!cur) throw notFound("Dashboard");
    expectRev(ctx, "dashboard", cur, rev);
    const next = { ...cur, ...input, updatedAt: now() };
    await checkDashboard(ctx, next);
    await putRecord(ctx, "dashboard", next, false);
    return json({ ...next, standard: false });
  },
});

export const deleteDashboard = defineEndpoint({
  name: "dashboards.delete",
  method: "DELETE",
  path: "/api/v1/dashboards/:id",
  output: ok,
  async run(ctx) {
    const id = ctx.params.id!;
    if (isStandardId(id))
      throw new ApiError(409, "read_only", "Standard dashboards cannot be deleted.");
    if (!(await getRecord<StoredDashboard>(ctx, "dashboard", id))) throw notFound("Dashboard");
    await deleteRecord(ctx, "dashboard", id);
    return json({ ok: true });
  },
});

export interface ComponentRun {
  id: string;
  report: { id: string; name: string; source: string; standard: boolean } | null;
  result: ReportResult | null;
  error: string | null;
}

/**
 * POST /api/v1/dashboards/:id/run: every component's report, run with the dashboard's filters. One
 * request for the whole page, so the Overview costs one call however many components it has.
 */
export const runDashboard = defineEndpoint({
  name: "dashboards.run",
  method: "POST",
  path: "/api/v1/dashboards/:id/run",
  output: dashboardRun,
  input: z.strictObject({
    /** Field id to a chosen value. Applied to every report that has the field. */
    filters: z.record(z.string().max(40), z.string().max(80)).optional(),
    range: z.enum(keys(RANGES)).optional(),
    /** "mine" keeps only records owned by the person being run as, where a report has an owner. */
    scope: scopeSchema.optional(),
  }),
  async run(ctx, input) {
    const dash = await findDashboard(ctx, ctx.params.id!);
    if (!dash) throw notFound("Dashboard");
    const defs = await listRecords<ObjectDef>(ctx, "objdef");
    const data = await loadReportData(ctx);
    const rowsBy = new Map<string, ReturnType<typeof buildRows>>();
    const rowsOf = (s: string) => {
      if (!rowsBy.has(s)) rowsBy.set(s, buildRows(s, data));
      return rowsBy.get(s)!;
    };
    const allowed = (await loadAccess(ctx)).permissions;
    const day = now().slice(0, 10);
    const chosen = Object.entries(input.filters ?? {}).filter(
      ([f, v]) => dash.filters.includes(f) && v !== "",
    );
    const options: Record<string, Set<string>> = Object.fromEntries(
      dash.filters.map((f) => [f, new Set<string>()]),
    );

    const components: ComponentRun[] = [];
    for (const c of dash.components) {
      const rep = await findReport(ctx, c.reportId);
      if (!rep) {
        components.push({
          id: c.id,
          report: null,
          result: null,
          error: "The report behind this component was deleted.",
        });
        continue;
      }
      const meta = sourceMeta(rep.source, defs);
      if (!meta) {
        components.push({
          id: c.id,
          report: { id: rep.id, name: rep.name, source: rep.source, standard: rep.standard },
          result: null,
          error: "The object behind this report was deleted.",
        });
        continue;
      }
      if (!allowed.has(`${sourceResource(rep.source)}:read`)) {
        components.push({
          id: c.id,
          report: { id: rep.id, name: rep.name, source: rep.source, standard: rep.standard },
          result: null,
          error: "Your profile cannot see the data behind this component.",
        });
        continue;
      }
      const rows = rowsOf(rep.source);
      for (const f of dash.filters)
        if (meta.fields.some((x) => x.id === f))
          for (const r of rows)
            if (typeof r[f] === "string" && r[f]) options[f]!.add(r[f] as string);
      const extra: Filter[] = [
        ...chosen
          .filter(([f]) => meta.fields.some((x) => x.id === f))
          .map(([field, value]) => ({ field, op: "eq" as const, value })),
        ...(await scopeFilters(
          ctx,
          input.scope,
          meta.fields.some((x) => x.id === "owner"),
        )),
      ];
      components.push({
        id: c.id,
        report: { id: rep.id, name: rep.name, source: rep.source, standard: rep.standard },
        result: runReport(rep, meta, rows, day, { filters: extra, range: input.range }),
        error: null,
      });
    }
    return json({
      dashboard: dash,
      components,
      options: Object.fromEntries(Object.entries(options).map(([f, s]) => [f, [...s].sort()])),
      asOf: now(),
    });
  },
});
