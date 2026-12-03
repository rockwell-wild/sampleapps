import { describe, expect, it } from "vitest";
import { DEFAULT_WIDGETS, OPEN, compute, sanitizeWidgets, type Widget } from "@/lib/q2c/dashboard";

const w = (p: Partial<Widget>): Widget => ({ ...DEFAULT_WIDGETS[0]!, ...p });

describe("dashboard widgets", () => {
  it("accepts the defaults and drops malformed or unsupported saved widgets", () => {
    expect(sanitizeWidgets(DEFAULT_WIDGETS)).toHaveLength(DEFAULT_WIDGETS.length);
    const bad = [
      { id: "a", source: "nope", measure: "count", group: "none", view: "kpi" },
      // discount is not available on contracts
      { ...DEFAULT_WIDGETS[0], id: "b", source: "contracts", measure: "discount" },
      { ...DEFAULT_WIDGETS[0], id: "c", title: "x".repeat(200), status: "Bogus", view: "kpi" },
      { ...DEFAULT_WIDGETS[0], id: "c" },
      null,
      "text",
    ];
    const out = sanitizeWidgets(bad)!;
    expect(out.map((x) => x.id)).toEqual(["c"]);
    expect(out[0]!.title).toHaveLength(60);
    expect(out[0]!.status).toBe("");
    expect(sanitizeWidgets("nope")).toBeNull();
  });

  it("a grouped widget never keeps the number view", () => {
    const out = sanitizeWidgets([
      { ...DEFAULT_WIDGETS[0], id: "z", group: "status", view: "kpi" },
    ])!;
    expect(out[0]!.view).toBe("bar");
  });

  it("computes nothing but a zero total with no data", () => {
    const r = compute(w({ group: "status", measure: "count" }), []);
    expect(r.empty).toBe(true);
    expect(r.total.value).toBe(0);
    expect(compute(w({ status: OPEN }), []).total.text).toBe("$0.00");
  });
});
