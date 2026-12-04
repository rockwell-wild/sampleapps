import { describe, expect, it } from "vitest";
import { getProduct } from "@/lib/catalog";
import { evaluate, pricedOptions, type Selection } from "@/lib/rules";

const platform = getProduct("fernvale-platform")!.config!;
const desk = getProduct("altis-desk")!.config!;

const sel = (over: Selection = {}): Selection => ({
  edition: "pro",
  modules: [],
  users: "m",
  support: "standard",
  ...over,
});

describe("rules engine: platform", () => {
  it("accepts a valid configuration", () => {
    const r = evaluate(platform, sel({ modules: ["analytics", "sso"] }), 120);
    expect(r.valid).toBe(true);
    expect(r.violations).toEqual([]);
  });

  it("requires edition, tier and support (required attributes)", () => {
    const r = evaluate(platform, {}, 50);
    expect(r.valid).toBe(false);
    expect(r.violations.map((v) => v.message)).toEqual(
      expect.arrayContaining(["Select edition", "Select user tier", "Select support level"]),
    );
  });

  it("disables dependent options with an explanation (requires)", () => {
    const r = evaluate(platform, sel({ edition: "starter", users: "s" }), 20);
    const sso = r.optionState["modules:sso"]!;
    expect(sso.disabled).toBe(true);
    expect(sso.reasons).toEqual([
      "Single sign-on requires the Professional or Enterprise edition.",
    ]);
    expect(r.optionState["support:mission"]!.disabled).toBe(true);
    expect(r.optionState["support:mission"]!.reasons[0]).toMatch(/Enterprise/);
    expect(r.optionState["modules:sandbox"]!.disabled).toBe(true);
  });

  it("disables excluded options (excludes)", () => {
    const r = evaluate(platform, sel({ edition: "starter", users: "s" }), 20);
    expect(r.optionState["modules:automation"]!.disabled).toBe(true);
    expect(r.optionState["modules:automation"]!.reasons).toEqual([
      "Automation is not available on the Starter edition.",
    ]);
  });

  it("blocks switching edition down while a dependent module is selected, and says why", () => {
    const r = evaluate(platform, sel({ modules: ["sso"] }), 120);
    const starter = r.optionState["edition:starter"]!;
    expect(starter.disabled).toBe(true);
    expect(starter.reasons).toContain(
      "Single sign-on requires the Professional or Enterprise edition.",
    );
    expect(r.optionState["edition:enterprise"]!.disabled).toBe(false);
  });

  it("enforces the bundle group max and disables the third module", () => {
    const r = evaluate(platform, sel({ modules: ["analytics", "automation"] }), 120);
    expect(r.valid).toBe(true);
    const sso = r.optionState["modules:sso"]!;
    expect(sso.disabled).toBe(true);
    expect(sso.reasons[0]).toMatch(/at most two/);
    const bad = evaluate(platform, sel({ modules: ["analytics", "automation", "sso"] }), 120);
    expect(bad.valid).toBe(false);
    expect(bad.violations.some((v) => v.kind === "group_max")).toBe(true);
  });

  it("group max does not apply on Enterprise", () => {
    const r = evaluate(
      platform,
      sel({ edition: "enterprise", users: "l", modules: ["analytics", "automation", "sso"] }),
      300,
    );
    expect(r.valid).toBe(true);
  });

  it("auto-includes audit logs on Enterprise and locks them", () => {
    const r = evaluate(platform, sel({ edition: "enterprise", users: "l" }), 300);
    expect(r.normalized.modules).toContain("audit");
    const audit = r.optionState["modules:audit"]!;
    expect(audit).toMatchObject({ selected: true, included: true, disabled: true });
    expect(audit.reasons).toEqual(["Audit logs are included with the Enterprise edition."]);
    const priced = pricedOptions(platform, r).find((o) => o.ref === "modules:audit")!;
    expect(priced.waived).toBe(true);
    expect(priced.amountMinor).toBe(0);
  });

  it("an explicitly chosen included option is still waived", () => {
    const r = evaluate(
      platform,
      sel({ edition: "enterprise", users: "l", modules: ["audit"] }),
      300,
    );
    expect(r.valid).toBe(true);
    expect(pricedOptions(platform, r).find((o) => o.ref === "modules:audit")!.waived).toBe(true);
  });

  it("enforces qty rules (min/max, conditional)", () => {
    expect(evaluate(platform, sel({ users: "m" }), 300).violations.map((v) => v.message)).toContain(
      "The Medium tier covers 26 to 250 users.",
    );
    expect(evaluate(platform, sel({ users: "m" }), 26).valid).toBe(true);
    expect(evaluate(platform, sel({ users: "m" }), 25).valid).toBe(false);
    expect(evaluate(platform, sel({ users: "m" }), 250).valid).toBe(true);
    expect(evaluate(platform, sel({ users: "m" }), 251).valid).toBe(false);
    expect(
      evaluate(platform, sel({ edition: "starter", users: "m" }), 120).violations.map(
        (v) => v.message,
      ),
    ).toContain("Starter is limited to 100 users.");
    expect(
      evaluate(
        platform,
        sel({ edition: "enterprise", users: "s", modules: [] }),
        10,
      ).violations.map((v) => v.message),
    ).toContain("Enterprise requires at least 25 users.");
  });

  it("rejects unknown options and multiple values for a single-select", () => {
    const r1 = evaluate(platform, sel({ modules: ["nope"] }), 50);
    expect(r1.valid).toBe(false);
    expect(r1.violations[0]!.kind).toBe("unknown_option");
    const r2 = evaluate(platform, sel({ edition: ["pro", "enterprise"] }), 50);
    expect(r2.violations.some((v) => v.kind === "single_only")).toBe(true);
  });

  it("is pure and deterministic", () => {
    const a = evaluate(platform, sel({ modules: ["analytics"] }), 120);
    const b = evaluate(platform, sel({ modules: ["analytics"] }), 120);
    expect(a).toEqual(b);
  });

  it("does not mutate the selection", () => {
    const s = sel({ modules: ["analytics"] });
    const copy = JSON.parse(JSON.stringify(s));
    evaluate(platform, s, 120);
    expect(s).toEqual(copy);
  });
});

describe("rules engine: desk", () => {
  const d = (over: Selection = {}): Selection => ({
    size: "w150",
    top: "oak",
    frame: "black",
    monitors: "none",
    features: [],
    backboard: "none",
    light: "none",
    ...over,
  });

  it("disables the cable tray, the drawer and two monitors on the 120 cm size", () => {
    const r = evaluate(desk, d({ size: "w120" }), 1);
    expect(r.optionState["features:cable_tray"]!.disabled).toBe(true);
    expect(r.optionState["features:cable_tray"]!.reasons).toEqual([
      "The cable tray does not fit the 120 cm top.",
    ]);
    expect(r.optionState["features:drawer"]!.disabled).toBe(true);
    expect(r.optionState["monitors:two"]!.disabled).toBe(true);
    expect(r.optionState["monitors:one"]!.disabled).toBe(false);
  });

  it("blocks shrinking the desk while the tray or two monitors are selected", () => {
    expect(
      evaluate(desk, d({ features: ["cable_tray"] }), 1).optionState["size:w120"]!.disabled,
    ).toBe(true);
    const r = evaluate(desk, d({ monitors: "two" }), 1);
    expect(r.optionState["size:w120"]!.disabled).toBe(true);
    expect(r.optionState["size:w180"]!.disabled).toBe(false);
  });

  it("wires built-in power through the cable tray", () => {
    const bad = evaluate(desk, d({ features: ["power"] }), 1);
    expect(bad.valid).toBe(false);
    expect(bad.violations.map((v) => v.message)).toContain(
      "Built-in power is wired through the cable tray. Add the tray first.",
    );
    expect(evaluate(desk, d({ features: ["power", "cable_tray"] }), 1).valid).toBe(true);
  });

  it("mounts the light on a backboard", () => {
    const bad = evaluate(desk, d({ light: "led" }), 1);
    expect(bad.valid).toBe(false);
    expect(bad.violations.map((v) => v.message)).toContain(
      "The light mounts on the backboard. Choose a backboard first.",
    );
    for (const backboard of ["slate", "sand", "sage"])
      expect(evaluate(desk, d({ light: "led", backboard }), 1).valid).toBe(true);
  });

  it("accepts every combination that passes the rules, and only those", () => {
    let valid = 0;
    let total = 0;
    const featureSets = [
      [],
      ["cable_tray"],
      ["power"],
      ["drawer"],
      ["cable_tray", "power"],
      ["cable_tray", "drawer"],
      ["power", "drawer"],
      ["cable_tray", "power", "drawer"],
    ];
    for (const size of ["w120", "w150", "w180"])
      for (const monitors of ["none", "one", "two"])
        for (const features of featureSets)
          for (const backboard of ["none", "slate"])
            for (const light of ["none", "led"]) {
              total++;
              const r = evaluate(desk, d({ size, monitors, features, backboard, light }), 1);
              const expected =
                !(
                  size === "w120" &&
                  (features.includes("cable_tray") || features.includes("drawer"))
                ) &&
                !(size === "w120" && monitors === "two") &&
                !(features.includes("power") && !features.includes("cable_tray")) &&
                !(light === "led" && backboard === "none");
              expect(r.valid, JSON.stringify({ size, monitors, features, backboard, light })).toBe(
                expected,
              );
              if (r.valid) valid++;
            }
    expect(total).toBe(3 * 3 * 8 * 2 * 2);
    expect(valid).toBeGreaterThan(0);
  });
});
