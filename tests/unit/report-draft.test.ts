import { describe, expect, it } from "vitest";
import {
  blank,
  fixBucket,
  groupable,
  opLabel,
  summable,
  toDef,
  type Loaded,
  type Source,
} from "@/components/q2c/reports/report-draft";
import { validateReport } from "@/lib/reports/validate";
import type { FieldMeta } from "@/lib/reports/types";

const fields: FieldMeta[] = [
  { id: "name", label: "Name", kind: "text" },
  { id: "created", label: "Created", kind: "date" },
  { id: "amount", label: "Amount", kind: "money" },
] as FieldMeta[];
const source = {
  id: "orders",
  label: "Orders",
  fields,
  dateField: "created",
  formulas: [],
  options: {},
  records: 0,
} as Source;

describe("report drafts", () => {
  it("starts a new report that passes validation", () => {
    const def = blank(source);
    expect(def).toMatchObject({ name: "New orders report", source: "orders", format: "tabular" });
    expect(def.dateField).toBe("created");
    expect(validateReport(def, source)).toBeNull();
  });

  it("keeps only the saved fields of a loaded report", () => {
    const loaded = { ...blank(source), id: "rep_1", standard: true } as Loaded;
    const def = toDef(loaded);
    expect(def).not.toHaveProperty("id");
    expect(def).not.toHaveProperty("standard");
    expect(def).toEqual(blank(source));
  });

  it("gives date groups a bucket and drops it from other fields", () => {
    expect(fixBucket({ field: "created" }, fields)).toEqual({ field: "created", bucket: "month" });
    expect(fixBucket({ field: "created", bucket: "year" }, fields).bucket).toBe("year");
    expect(fixBucket({ field: "name", bucket: "year" }, fields)).toEqual({
      field: "name",
      bucket: undefined,
    });
  });

  it("groups by text and dates, sums numbers, and words date operators as time", () => {
    expect(fields.filter(groupable).map((f) => f.id)).toEqual(["name", "created"]);
    expect(fields.filter(summable).map((f) => f.id)).toEqual(["amount"]);
    expect(opLabel("gt", "date")).toBe("after");
    expect(opLabel("gt", "number")).not.toBe("after");
    expect(opLabel("contains", "date")).toBe("contains");
  });
});
