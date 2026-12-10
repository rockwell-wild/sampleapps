import "@/lib/zod-config";
import { z } from "zod";
import { BUCKETS, CHARTS, COMPONENT_TYPES, FORMATS, FUNCS, OPS, RANGES } from "@/lib/reports/types";
import { isoTime, named } from "./kit";

/* Reports and dashboards. */

const keys = <T extends object>(o: T) =>
  Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const fieldKind = z.enum(["text", "number", "money", "percent", "date", "bool"]);
const cell = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const row = z.record(z.string(), cell).describe("One record, keyed by field id.");
const value = z.number().nullable();
/** Set by the store on every write; records saved before it was have none. */
const storedRev = z.number().int().optional();

const group = z.strictObject({ field: z.string(), bucket: z.enum(keys(BUCKETS)).optional() });
const reportDef = {
  name: z.string(),
  description: z.string(),
  folder: z.string(),
  source: z.string(),
  format: z.enum(keys(FORMATS)),
  columns: z.array(z.string()),
  filters: z.array(
    named(
      "ReportFilter",
      z.strictObject({
        field: z.string(),
        op: z.enum(keys(OPS)),
        value: z.string(),
        value2: z.string().optional(),
      }),
    ),
  ),
  logic: z.enum(["all", "any"]),
  dateField: z.string().nullable(),
  range: z.enum(keys(RANGES)),
  groups: z.array(group),
  colGroup: group.nullable(),
  measures: z.array(z.strictObject({ fn: z.enum(keys(FUNCS)), field: z.string().optional() })),
  detail: z.boolean(),
  sort: z.strictObject({ by: z.string(), dir: z.enum(["asc", "desc"]) }).nullable(),
  limit: z.number().int(),
  chart: z.strictObject({ type: z.enum(keys(CHARTS)), measure: z.number().int() }),
};
/** Standard reports and dashboards are built in: they have no timestamps or version. */
const saved = {
  id: z.string(),
  standard: z.boolean().describe("Built in and read only. Save a copy to change it."),
  createdAt: isoTime.optional(),
  updatedAt: isoTime.optional(),
  rev: storedRev,
};

export const report = named("Report", z.strictObject({ ...reportDef, ...saved }));
/** A report the visitor saved: always has its timestamps. */
export const savedReport = named(
  "SavedReport",
  report.required({ createdAt: true, updatedAt: true }),
  "A report the visitor saved.",
);
export const reportList = z.strictObject({
  data: z.array(
    named(
      "ReportSummary",
      z.strictObject({
        id: z.string(),
        standard: z.boolean(),
        name: z.string(),
        description: z.string(),
        folder: z.string(),
        source: z.string(),
        sourceLabel: z.string(),
        format: z.enum(keys(FORMATS)),
        measures: z.array(z.string()).describe("Each measure's label."),
        grouped: z.boolean(),
        chart: z.enum(keys(CHARTS)),
        updatedAt: isoTime.nullable(),
      }),
    ),
  ),
});
export const reportSourceList = z.strictObject({
  data: z.array(
    named(
      "ReportSource",
      z.strictObject({
        id: z.string(),
        label: z.string(),
        fields: z.array(z.strictObject({ id: z.string(), label: z.string(), kind: fieldKind })),
        dateField: z.string().nullable(),
        formulas: z.array(z.enum(["wdisc", "wmargin"])),
        options: z
          .record(z.string(), z.array(z.string()))
          .describe("Text fields with a short, closed list of values, for the builder to offer."),
        records: z.number().int(),
      }),
      "Something a report can be built on, with the fields the visitor's profile may read.",
    ),
  ),
});

interface GroupNodeOut {
  key: string;
  label: string;
  count: number;
  values: (number | null)[];
  children?: GroupNodeOut[];
  rows?: z.infer<typeof row>[];
}
const groupNode: z.ZodType<GroupNodeOut> = named(
  "ReportGroup",
  z.strictObject({
    key: z.string(),
    label: z.string(),
    count: z.number().int(),
    values: z.array(value),
    get children() {
      return z.array(groupNode).optional();
    },
    rows: z.array(row).optional(),
  }),
  "A group with its subtotals, and its subgroups or detail rows.",
);

export const reportResult = named(
  "ReportResult",
  z.strictObject({
    format: z.enum(keys(FORMATS)),
    columns: z.array(z.strictObject({ id: z.string(), label: z.string(), kind: fieldKind })),
    measures: z.array(z.strictObject({ label: z.string(), kind: fieldKind })),
    rows: z.array(row),
    groups: z.array(groupNode),
    matrix: z
      .strictObject({
        rowLabels: z.array(z.string()),
        colLabels: z.array(z.string()),
        cells: z.array(z.array(value)),
        rowTotals: z.array(value),
        colTotals: z.array(value),
        grand: value,
        rowKeys: z.array(z.string()),
      })
      .nullable(),
    total: z.strictObject({ count: z.number().int(), values: z.array(value) }),
    chart: z.strictObject({
      categories: z.array(z.string()),
      series: z.array(z.strictObject({ name: z.string(), values: z.array(value) })),
      kind: fieldKind,
    }),
    matched: z.number().int().describe("Records that passed the filters."),
    truncated: z.boolean().describe("True when groups or rows were cut at the limit."),
  }),
);
export const reportRun = z.strictObject({ result: reportResult, asOf: isoTime });

export const dashboard = named(
  "Dashboard",
  z.strictObject({
    name: z.string(),
    description: z.string(),
    filters: z.array(z.string()).describe("Field ids the dashboard can be filtered by."),
    components: z.array(
      named(
        "DashboardComponent",
        z.strictObject({
          id: z.string(),
          title: z.string(),
          reportId: z.string(),
          type: z.enum(keys(COMPONENT_TYPES)),
          measure: z.number().int(),
          width: z.literal([1, 2, 3, 4]),
          goal: z.number().nullable(),
        }),
      ),
    ),
    ...saved,
  }),
);
export const savedDashboard = named(
  "SavedDashboard",
  dashboard.required({ createdAt: true, updatedAt: true }),
  "A dashboard the visitor saved.",
);
export const dashboardList = z.strictObject({
  data: z.array(
    z.strictObject({
      id: z.string(),
      standard: z.boolean(),
      name: z.string(),
      description: z.string(),
      components: z.number().int().describe("How many components it has."),
    }),
  ),
});
export const dashboardRun = z.strictObject({
  dashboard,
  components: z.array(
    z.strictObject({
      id: z.string(),
      report: z
        .strictObject({
          id: z.string(),
          name: z.string(),
          source: z.string(),
          standard: z.boolean(),
        })
        .nullable(),
      result: reportResult.nullable(),
      error: z.string().nullable().describe("Why this component has no result, in plain words."),
    }),
  ),
  options: z.record(z.string(), z.array(z.string())).describe("Values for each dashboard filter."),
  asOf: isoTime,
});
