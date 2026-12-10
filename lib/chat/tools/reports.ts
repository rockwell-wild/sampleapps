import "server-only";
import { tool } from "ai";
import { z } from "zod";
import {
  createDashboard,
  getDashboard,
  listDashboards,
  patchDashboard,
} from "@/lib/api/endpoints/dashboards";
import {
  REPORT_ID,
  createReport,
  getReport,
  listReports,
  reportSources,
  runAdHoc,
  runSaved,
} from "@/lib/api/endpoints/reports";
import { compactResult, compactSpecSchema, resultFacts, specToDef } from "@/lib/reports/spec";
import { validateReport } from "@/lib/reports/validate";
import {
  COMPONENT_TYPES,
  type ComponentType,
  type ReportDef,
  type ReportResult,
  type SourceMeta,
} from "@/lib/reports/types";
import { safeText } from "../summarize";
import { idPattern } from "@/lib/ids";
import { type Kit } from "./kit";

/** Reports and dashboards. */
export function reportsTools(k: Kit) {
  const { ok, err, guarded, step, clean } = k;
  return {
    list_reports: tool({
      description:
        "List the standard and saved reports, the dashboards, and the report types (what a report can look at, custom objects included). Read-only.",
      inputSchema: z.strictObject({}),
      execute: guarded(async () => {
        const [reps, dashes, srcs] = await Promise.all([
          step<{
            data: {
              id: string;
              name: string;
              sourceLabel: string;
              format: string;
              standard: boolean;
            }[];
          }>(listReports, undefined),
          step<{ data: { id: string; name: string; standard: boolean }[] }>(
            listDashboards,
            undefined,
          ),
          step<{ data: { id: string; label: string; records: number }[] }>(
            reportSources,
            undefined,
          ),
        ]);
        if (reps.failed) return reps.failed;
        if (dashes.failed) return dashes.failed;
        if (srcs.failed) return srcs.failed;
        return ok({
          reports: reps.body.data.slice(0, 40).map((r) => ({
            id: r.id,
            name: safeText(r.name, 80),
            type: r.sourceLabel,
            format: r.format,
            saved: !r.standard,
          })),
          dashboards: dashes.body.data.map((d) => ({
            id: d.id,
            name: safeText(d.name, 60),
            saved: !d.standard,
          })),
          reportTypes: srcs.body.data.map((s) => ({
            id: s.id,
            label: safeText(s.label, 40),
            records: s.records,
          })),
        });
      }),
    }),

    report_fields: tool({
      description:
        "The fields of one report type (id, label, kind) and, for short lists, their values. Use the ids in run_report. Read-only.",
      inputSchema: z.strictObject({ source: z.string().max(40) }),
      execute: guarded(async (i: { source: string }) => {
        const r = await step<{ data: (SourceMeta & { options: Record<string, string[]> })[] }>(
          reportSources,
          undefined,
        );
        if (r.failed) return r.failed;
        const src = r.body.data.find((s) => s.id === i.source);
        if (!src)
          return err(404, "not_found", "Unknown report type. Call list_reports to see them.");
        return ok({
          source: src.id,
          label: safeText(src.label, 40),
          dateField: src.dateField,
          fields: src.fields.map((f) => ({
            id: f.id,
            label: safeText(f.label, 40),
            kind: f.kind,
            ...(src.options[f.id] ? { values: src.options[f.id]!.slice(0, 12).map(clean) } : {}),
          })),
          weightedMeasures: src.formulas,
          notes:
            "Money is in US dollars. Percent filters are in percent. Group by a date with field:month, :quarter, :year or :day.",
        });
      }),
    }),

    run_report: tool({
      description:
        "Run a saved or standard report by id, or build one from a short spec and run it. Without grouping it lists records; groupBy gives a summary; columnsBy adds a matrix. Set save to keep a spec as a report. Read-only unless save is set.",
      inputSchema: z
        .strictObject({
          reportId: z.string().regex(REPORT_ID).optional(),
          report: compactSpecSchema.optional(),
          save: z.boolean().optional(),
        })
        .refine(
          (v) => (v.reportId === undefined) !== (v.report === undefined),
          "Give reportId or report",
        ),
      execute: guarded(
        async (i: {
          reportId?: string;
          report?: z.infer<typeof compactSpecSchema>;
          save?: boolean;
        }) => {
          let def: ReportDef;
          let result: ReportResult;
          let id: string | undefined = i.reportId;
          let label = "";
          if (i.reportId) {
            const d = await step<ReportDef>(getReport, undefined, { id: i.reportId });
            if (d.failed) return d.failed;
            const run = await step<{ result: ReportResult }>(runSaved, undefined, {
              id: i.reportId,
            });
            if (run.failed) return run.failed;
            def = d.body;
            result = run.body.result;
          } else {
            const srcs = await step<{ data: SourceMeta[] }>(reportSources, undefined);
            if (srcs.failed) return srcs.failed;
            const meta = srcs.body.data.find((s) => s.id === i.report!.source);
            if (!meta)
              return err(404, "not_found", "Unknown report type. Call list_reports to see them.");
            def = specToDef(i.report!, meta);
            const problem = validateReport(def, meta);
            if (problem) return err(422, "invalid_report", problem);
            const run = await step<{ result: ReportResult }>(runAdHoc, { report: def });
            if (run.failed) return run.failed;
            result = run.body.result;
            if (i.save) {
              const saved = await step<{ id: string }>(createReport, def);
              if (saved.failed) return saved.failed;
              id = saved.body.id;
            }
            label = meta.label;
          }
          return ok(
            {
              reportId: id ?? null,
              name: safeText(def.name, 80),
              format: def.format,
              saved: Boolean(id),
              ...compactResult(result, clean),
            },
            {
              kind: "report",
              id,
              title: safeText(def.name, 80),
              subtitle: `${label || def.source} report${id ? "" : ", not saved"}`,
              facts: resultFacts(result, clean),
              href: id ? `/quote-to-cash/reports/${id}` : undefined,
            },
          );
        },
      ),
    }),

    add_to_dashboard: tool({
      description:
        "Show a saved or standard report as a component on a dashboard of the visitor's (a new one when dashboardId is left out). Reports with no grouping can only be a metric, gauge or table.",
      inputSchema: z.strictObject({
        reportId: z.string().regex(REPORT_ID),
        type: z.enum(Object.keys(COMPONENT_TYPES) as [ComponentType, ...ComponentType[]]),
        title: z.string().trim().min(1).max(60).optional(),
        measure: z.number().int().min(0).max(3).optional(),
        dashboardId: z.string().regex(idPattern("dsh")).optional(),
      }),
      execute: guarded(
        async (i: {
          reportId: string;
          type: ComponentType;
          title?: string;
          measure?: number;
          dashboardId?: string;
        }) => {
          const d = await step<ReportDef>(getReport, undefined, { id: i.reportId });
          if (d.failed) return d.failed;
          const grouped = d.body.format !== "tabular" && d.body.groups.length > 0;
          if (!grouped && !["metric", "gauge", "table"].includes(i.type))
            return err(
              422,
              "invalid_component",
              "That report has no grouping, so it can only be a metric, gauge or table.",
            );
          const small = i.type === "metric" || i.type === "gauge";
          const comp = {
            id: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
            title: (i.title ?? d.body.name).slice(0, 60),
            reportId: i.reportId,
            type: i.type,
            measure: Math.min(i.measure ?? 0, Math.max(0, d.body.measures.length - 1)),
            width: small ? 1 : 2,
            goal: i.type === "gauge" ? 100 : null,
          };
          let dashId: string;
          let name: string;
          if (i.dashboardId) {
            const cur = await step<{ name: string; components: unknown[] }>(
              getDashboard,
              undefined,
              { id: i.dashboardId },
            );
            if (cur.failed) return cur.failed;
            const up = await step<{ id: string; name: string }>(
              patchDashboard,
              { components: [...cur.body.components, comp] },
              { id: i.dashboardId },
            );
            if (up.failed) return up.failed;
            dashId = up.body.id;
            name = up.body.name;
          } else {
            const made = await step<{ id: string; name: string }>(createDashboard, {
              name: "My dashboard",
              description: "",
              filters: ["industry"],
              components: [comp],
            });
            if (made.failed) return made.failed;
            dashId = made.body.id;
            name = made.body.name;
          }
          return ok(
            { dashboardId: dashId, component: comp.title },
            {
              kind: "dashboard",
              id: dashId,
              title: safeText(name, 60),
              subtitle: `Added "${safeText(comp.title, 60)}" as a ${i.type}`,
              href: `/quote-to-cash?d=${dashId}`,
            },
          );
        },
      ),
    }),
  };
}
