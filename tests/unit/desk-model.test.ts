import { describe, expect, it } from "vitest";
import { getProduct } from "@/lib/catalog";
import { buildDesk, FRAME_COLORS, SIZE_M, TOP_COLORS } from "@/lib/desk/model";
import { evaluate } from "@/lib/rules";

const base = { size: "w150", top: "oak", frame: "black", accessory: "none" };
const ids = (s: Record<string, string>) => buildDesk(s).parts.map((p) => p.id);

describe("desk model", () => {
  it("scales the top with the size option", () => {
    for (const [id, w] of Object.entries(SIZE_M)) {
      const m = buildDesk({ ...base, size: id });
      expect(m.widthM).toBe(w);
      expect(m.parts.find((p) => p.id === "top")!.size[0]).toBe(w);
    }
  });

  it("colors the top and frame from the options", () => {
    for (const [id, c] of Object.entries(TOP_COLORS))
      expect(buildDesk({ ...base, top: id }).parts.find((p) => p.id === "top")!.color).toBe(c);
    for (const [id, c] of Object.entries(FRAME_COLORS))
      expect(buildDesk({ ...base, frame: id }).parts.find((p) => p.id === "column-l")!.color).toBe(
        c,
      );
  });

  it("adds exactly the parts of the chosen accessory", () => {
    expect(ids(base)).toEqual(["top", "column-l", "column-r", "foot-l", "foot-r", "rail"]);
    expect(ids({ ...base, accessory: "cable_tray" })).toContain("cable-tray");
    expect(ids({ ...base, accessory: "monitor_arm" })).toEqual(
      expect.arrayContaining(["arm-pole", "arm-beam", "monitor"]),
    );
    expect(ids({ ...base, accessory: "drawer" })).toContain("drawer");
    expect(ids({ ...base, accessory: "drawer" })).not.toContain("cable-tray");
  });

  it("keeps the legs inside the top and everything above the floor", () => {
    for (const size of Object.keys(SIZE_M)) {
      const m = buildDesk({ ...base, size, accessory: "monitor_arm" });
      for (const p of m.parts) {
        const half = p.kind === "box" ? p.size[1] / 2 : p.size[1] / 2;
        expect(p.position[1] - half).toBeGreaterThanOrEqual(-1e-9);
      }
      const legs = m.parts.filter((p) => p.id.startsWith("column"));
      for (const l of legs)
        expect(Math.abs(l.position[0]) + l.size[0] / 2).toBeLessThan(m.widthM / 2);
    }
  });

  it("falls back to defaults for unknown or missing values", () => {
    const m = buildDesk({ size: "nope", top: undefined });
    expect(m.widthM).toBe(1.5);
    expect(m.parts.find((p) => p.id === "top")!.color).toBe(TOP_COLORS.oak);
  });

  it("accepts array-valued selections", () => {
    expect(buildDesk({ ...base, size: ["w180"] }).widthM).toBe(1.8);
  });

  it("describes the configuration for assistive tech", () => {
    expect(
      buildDesk({ size: "w180", top: "walnut", frame: "silver", accessory: "monitor_arm" })
        .description,
    ).toBe("Standing desk, 180 centimetre walnut top, silver frame, monitor arm.");
  });

  it("is deterministic and does not mutate input", () => {
    const s = { ...base };
    expect(buildDesk(s)).toEqual(buildDesk(s));
    expect(s).toEqual(base);
  });

  it("has a visual for every option the catalog offers", () => {
    const cfg = getProduct("altis-desk")!.config!;
    for (const attr of cfg.attributes) {
      for (const opt of attr.options) {
        const sel = { ...base, [attr.id]: opt.id };
        const m = buildDesk(sel);
        if (attr.id === "size") expect(m.widthM).toBe(SIZE_M[opt.id as keyof typeof SIZE_M]);
        if (attr.id === "top")
          expect(m.parts[0]!.color).toBe(TOP_COLORS[opt.id as keyof typeof TOP_COLORS]);
        if (attr.id === "frame")
          expect(m.parts[1]!.color).toBe(FRAME_COLORS[opt.id as keyof typeof FRAME_COLORS]);
        if (attr.id === "accessory" && opt.id !== "none") expect(m.parts.length).toBeGreaterThan(6);
      }
    }
    // and the rules engine accepts the defaults
    expect(evaluate(cfg, base, 1).valid).toBe(true);
  });
});
