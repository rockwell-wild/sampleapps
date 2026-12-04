import { describe, expect, it } from "vitest";
import { getProduct } from "@/lib/catalog";
import {
  BACKBOARD_COLORS,
  buildDesk,
  FRAME_COLORS,
  LIGHT_COLOR,
  SIZE_M,
  TOP_COLORS,
} from "@/lib/desk/model";
import { evaluate, type Selection } from "@/lib/rules";

const base: Selection = {
  size: "w150",
  top: "oak",
  frame: "black",
  monitors: "none",
  features: [],
  backboard: "none",
  light: "none",
};
const ids = (s: Selection, view?: { lightOn?: boolean }) =>
  buildDesk(s, view).parts.map((p) => p.id);
const CORE = ["top", "column-l", "column-r", "foot-l", "foot-r", "rail"];

describe("desk model", () => {
  it("scales the top with the size option", () => {
    for (const [id, w] of Object.entries(SIZE_M)) {
      const m = buildDesk({ ...base, size: id });
      expect(m.widthM).toBe(w);
      expect(m.parts.find((p) => p.id === "top")!.size[0]).toBe(w);
    }
  });

  it("colors the top, frame and backboard from the options", () => {
    for (const [id, c] of Object.entries(TOP_COLORS))
      expect(buildDesk({ ...base, top: id }).parts.find((p) => p.id === "top")!.color).toBe(c);
    for (const [id, c] of Object.entries(FRAME_COLORS))
      expect(buildDesk({ ...base, frame: id }).parts.find((p) => p.id === "column-l")!.color).toBe(
        c,
      );
    for (const [id, c] of Object.entries(BACKBOARD_COLORS))
      expect(
        buildDesk({ ...base, backboard: id }).parts.find((p) => p.id === "backboard")!.color,
      ).toBe(c);
  });

  it("has no extras by default", () => {
    expect(ids(base)).toEqual(CORE);
    expect(buildDesk(base).light).toBeNull();
  });

  it("draws one or two monitors", () => {
    expect(ids({ ...base, monitors: "one" })).toEqual(
      expect.arrayContaining(["arm-pole", "monitor"]),
    );
    expect(ids({ ...base, monitors: "one" })).not.toContain("monitor-2");
    const two = ids({ ...base, monitors: "two" });
    expect(two).toEqual(expect.arrayContaining(["monitor-1", "monitor-2"]));
    expect(two).not.toContain("monitor");
  });

  it("keeps two monitors from overlapping each other or leaving the top", () => {
    const m = buildDesk({ ...base, size: "w150", monitors: "two" });
    const a = m.parts.find((p) => p.id === "monitor-1")!;
    const b = m.parts.find((p) => p.id === "monitor-2")!;
    expect(b.position[0] - b.size[0] / 2).toBeGreaterThan(a.position[0] + a.size[0] / 2);
    expect(b.position[0] + b.size[0] / 2).toBeLessThan(m.widthM / 2);
  });

  it("adds exactly the parts of each chosen feature, in any combination", () => {
    expect(ids({ ...base, features: ["cable_tray"] })).toContain("cable-tray");
    expect(ids({ ...base, features: ["power"] })).toEqual(
      expect.arrayContaining(["power-module", "power-socket-1", "power-socket-2", "power-usb"]),
    );
    expect(ids({ ...base, features: ["drawer"] })).toContain("drawer");
    const all = ids({ ...base, features: ["cable_tray", "power", "drawer"] });
    expect(all).toEqual(expect.arrayContaining(["cable-tray", "power-module", "drawer"]));
    expect(ids({ ...base, features: ["drawer"] })).not.toContain("cable-tray");
  });

  it("puts the light on the backboard, and only with a backboard", () => {
    expect(ids({ ...base, light: "led" })).not.toContain("light-bar");
    expect(buildDesk({ ...base, light: "led" }).light).toBeNull();
    const m = buildDesk({ ...base, backboard: "slate", light: "led" });
    expect(m.parts.map((p) => p.id)).toEqual(expect.arrayContaining(["backboard", "light-bar"]));
    expect(m.light).toEqual({ on: true, color: LIGHT_COLOR });
  });

  it("lights and unlights the bar, and says which in the description", () => {
    const sel = { ...base, backboard: "sand", light: "led" };
    const on = buildDesk(sel, { lightOn: true });
    const off = buildDesk(sel, { lightOn: false });
    expect(on.parts.find((p) => p.id === "light-bar")!.color).toBe(LIGHT_COLOR);
    expect(off.parts.find((p) => p.id === "light-bar")!.color).not.toBe(LIGHT_COLOR);
    expect(on.parts.find((p) => p.id === "light-bar")!.glow).toBe(LIGHT_COLOR);
    expect(on.light?.on).toBe(true);
    expect(off.light?.on).toBe(false);
    expect(on.description).toContain("backboard light on");
    expect(off.description).toContain("backboard light off");
    // nothing else changes between the two
    expect(on.parts.filter((p) => p.id !== "light-bar")).toEqual(
      off.parts.filter((p) => p.id !== "light-bar"),
    );
  });

  it("keeps the legs inside the top and everything above the floor", () => {
    for (const size of Object.keys(SIZE_M)) {
      const m = buildDesk({
        ...base,
        size,
        monitors: "two",
        features: ["cable_tray", "power", "drawer"],
        backboard: "slate",
        light: "led",
      });
      for (const p of m.parts) expect(p.position[1] - p.size[1] / 2).toBeGreaterThanOrEqual(-1e-9);
      const legs = m.parts.filter((p) => p.id.startsWith("column"));
      for (const l of legs)
        expect(Math.abs(l.position[0]) + l.size[0] / 2).toBeLessThan(m.widthM / 2);
    }
  });

  it("falls back to defaults for unknown or missing values", () => {
    const m = buildDesk({ size: "nope", top: undefined, features: ["nope"], monitors: "many" });
    expect(m.widthM).toBe(1.5);
    expect(m.parts.find((p) => p.id === "top")!.color).toBe(TOP_COLORS.oak);
    expect(m.parts.map((p) => p.id)).toEqual(CORE);
  });

  it("accepts array-valued selections", () => {
    expect(buildDesk({ ...base, size: ["w180"] }).widthM).toBe(1.8);
  });

  it("describes the configuration for assistive tech", () => {
    expect(buildDesk(base).description).toBe(
      "Standing desk, 150 centimetre oak top, black frame, no extras.",
    );
    expect(
      buildDesk({
        size: "w180",
        top: "walnut",
        frame: "silver",
        monitors: "two",
        features: ["cable_tray", "power"],
        backboard: "slate",
        light: "led",
      }).description,
    ).toBe(
      "Standing desk, 180 centimetre walnut top, silver frame, two monitors, cable tray, built-in power, slate backboard and backboard light on.",
    );
  });

  it("is deterministic and does not mutate input", () => {
    const s = { ...base, features: ["drawer"] };
    const copy = JSON.parse(JSON.stringify(s));
    expect(buildDesk(s)).toEqual(buildDesk(s));
    expect(s).toEqual(copy);
  });

  it("has a visual for every option the catalog offers", () => {
    const cfg = getProduct("altis-desk")!.config!;
    for (const attr of cfg.attributes) {
      for (const opt of attr.options) {
        const value = attr.type === "multi" ? [opt.id] : opt.id;
        const sel = { ...base, backboard: "slate", light: "led", [attr.id]: value } as Selection;
        if (attr.id === "backboard") sel.light = "none";
        const m = buildDesk(sel);
        if (attr.id === "size") expect(m.widthM).toBe(SIZE_M[opt.id as keyof typeof SIZE_M]);
        if (attr.id === "top")
          expect(m.parts[0]!.color).toBe(TOP_COLORS[opt.id as keyof typeof TOP_COLORS]);
        if (attr.id === "frame")
          expect(m.parts[1]!.color).toBe(FRAME_COLORS[opt.id as keyof typeof FRAME_COLORS]);
        if (attr.id === "monitors" && opt.id !== "none")
          expect(m.parts.some((p) => p.id.startsWith("monitor"))).toBe(true);
        if (attr.id === "features") expect(m.parts.length).toBeGreaterThan(CORE.length);
        if (attr.id === "backboard" && opt.id !== "none")
          expect(m.parts.find((p) => p.id === "backboard")!.color).toBe(
            BACKBOARD_COLORS[opt.id as keyof typeof BACKBOARD_COLORS],
          );
        if (attr.id === "light" && opt.id === "led") expect(m.light).not.toBeNull();
      }
    }
    // and the rules engine accepts the defaults
    expect(evaluate(cfg, base, 1).valid).toBe(true);
  });
});
