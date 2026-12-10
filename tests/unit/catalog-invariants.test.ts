import { describe, expect, it } from "vitest";
import { PRODUCTS } from "@/lib/catalog/products";
import { evaluate } from "@/lib/rules/evaluate";
import type { ConfigModel } from "@/lib/rules/types";

/**
 * Combinations the pricing and rules engines do not handle, which no product uses today
 * (review finding P3-11). These tests keep a catalog edit from introducing one unnoticed.
 */
describe("catalog invariants", () => {
  it("a ramp or uplift product has no priced options (the schedule is built from the base unit price)", () => {
    const bad = PRODUCTS.filter((p) => p.ramp || p.uplift).flatMap((p) =>
      (p.config?.attributes ?? []).flatMap((a) =>
        a.options.filter((o) => o.price?.amountMinor).map((o) => `${p.id}:${a.id}:${o.id}`),
      ),
    );
    expect(bad).toEqual([]);
  });

  it("an includes rule only grants options in multi-choice attributes", () => {
    const bad = PRODUCTS.flatMap((p) => {
      const m = p.config;
      if (!m) return [];
      return m.rules.flatMap((r) =>
        r.type === "includes"
          ? r.options.filter(
              (o) => m.attributes.find((a) => a.id === o.split(":")[0])?.type !== "multi",
            )
          : [],
      );
    });
    expect(bad).toEqual([]);
  });
});

describe("rules: a single-choice attribute holds one option after includes", () => {
  const model: ConfigModel = {
    attributes: [
      {
        id: "plan",
        label: "Plan",
        type: "single",
        options: [
          { id: "basic", label: "Basic" },
          { id: "pro", label: "Pro" },
        ],
      },
      { id: "addon", label: "Add-on", type: "multi", options: [{ id: "sso", label: "SSO" }] },
    ],
    rules: [
      {
        id: "sso_gives_pro",
        type: "includes",
        when: { opt: "addon:sso" },
        options: ["plan:pro"],
        label: "Included with SSO",
      },
    ],
  } as ConfigModel;

  it("reports a violation when an include adds a second choice", () => {
    const r = evaluate(model, { plan: "basic", addon: ["sso"] }, 1);
    expect(r.valid).toBe(false);
    expect(r.violations).toContainEqual(
      expect.objectContaining({ kind: "single_only", options: ["plan:basic", "plan:pro"] }),
    );
  });

  it("disables the option that would cause it, with the reason", () => {
    const r = evaluate(model, { plan: "basic" }, 1);
    expect(r.valid).toBe(true);
    expect(r.optionState["addon:sso"]).toMatchObject({
      disabled: true,
      reasons: ["Plan allows only one choice"],
    });
  });

  it("allows the same include when the pick already matches", () => {
    expect(evaluate(model, { plan: "pro", addon: ["sso"] }, 1).valid).toBe(true);
  });
});
