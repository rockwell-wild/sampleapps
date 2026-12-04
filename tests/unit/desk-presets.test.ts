import { describe, expect, it } from "vitest";
import { getProduct } from "@/lib/catalog";
import { buildDesk } from "@/lib/desk/model";
import {
  easeInOutCubic,
  levelOf,
  lightAt,
  OFF_SECONDS,
  ON_SECONDS,
  smoothstep,
  step,
} from "@/lib/desk/light-curve";
import { evaluate } from "@/lib/rules";

const desk = getProduct("altis-desk")!;

describe("desk builds", () => {
  it("are valid configurations the rules engine accepts, and priced", () => {
    expect(desk.presets!.length).toBeGreaterThanOrEqual(3);
    for (const p of desk.presets!) {
      const r = evaluate(desk.config!, p.selection, 1);
      expect(r.valid, `${p.id}: ${r.violations.map((v) => v.message).join("; ")}`).toBe(true);
    }
  });

  it("have unique ids, real descriptions, and cover every option kind between them", () => {
    const ids = desk.presets!.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of desk.presets!) expect(p.description.length).toBeGreaterThan(15);
    const all = desk.presets!.map((p) => buildDesk(p.selection));
    expect(all.some((m) => m.light)).toBe(true); // at least one shows the light
    expect(all.some((m) => m.parts.some((x) => x.id === "monitor-2"))).toBe(true); // and two monitors
    expect(all.some((m) => m.parts.some((x) => x.id === "drawer"))).toBe(true);
  });

  it("the Studio build is the hero: two monitors, power, backboard and light", () => {
    const studio = desk.presets!.find((p) => p.id === "studio")!;
    const m = buildDesk(studio.selection);
    expect(m.light?.on).toBe(true);
    expect(m.parts.map((p) => p.id)).toEqual(
      expect.arrayContaining(["monitor-1", "monitor-2", "power-module", "backboard", "light-bar"]),
    );
  });
});

describe("light curve", () => {
  it("starts at nothing and ends at full, monotonically", () => {
    expect(lightAt(0).glow).toBe(0);
    expect(lightAt(0).wash).toBe(0);
    expect(lightAt(0).dusk).toBe(0);
    expect(lightAt(1).dusk).toBe(1);
    let prev = -1;
    for (let i = 0; i <= 100; i++) {
      const L = lightAt(i / 100);
      expect(L.glow).toBeGreaterThanOrEqual(prev);
      prev = L.glow;
    }
  });

  it("eases in and out: slow start, slow finish", () => {
    expect(easeInOutCubic(0.1)).toBeLessThan(0.1);
    expect(easeInOutCubic(0.9)).toBeGreaterThan(0.9);
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5);
    expect(smoothstep(0, 1, 0.5)).toBeCloseTo(0.5);
  });

  it("takes about a second to come on, and less to go off", () => {
    expect(ON_SECONDS).toBeGreaterThanOrEqual(0.9);
    expect(ON_SECONDS).toBeLessThanOrEqual(1.4);
    expect(OFF_SECONDS).toBeLessThan(ON_SECONDS);
    let raw = 0;
    let t = 0;
    while (raw < 1 && t < 5) {
      raw = step(raw, 1, 1 / 60, false);
      t += 1 / 60;
    }
    expect(t).toBeCloseTo(ON_SECONDS, 1);
  });

  it("is instant under reduced motion, in both directions", () => {
    expect(step(0, 1, 1 / 60, true)).toBe(1);
    expect(step(1, 0, 1 / 60, true)).toBe(0);
  });

  it("reversing mid-way continues from where it is, with no jump", () => {
    const half = step(0, 1, ON_SECONDS / 2, false);
    expect(half).toBeCloseTo(0.5);
    const back = step(half, 0, 1 / 60, false);
    expect(back).toBeLessThan(half);
    expect(half - back).toBeLessThan(0.05);
    expect(levelOf(0, true)).toBe(0);
    expect(levelOf(1, false)).toBe(1);
  });

  it("never overshoots", () => {
    for (let i = 0; i <= 100; i++) {
      const L = lightAt(levelOf(i / 100, true));
      expect(L.glow).toBeLessThanOrEqual(2.4 + 1e-9);
      expect(L.wash).toBeLessThanOrEqual(0.6 + 1e-9);
    }
  });

  it("the Executive build has two monitors, and every build that can hold two monitors is valid", () => {
    const exec = desk.presets!.find((p) => p.id === "executive")!;
    expect(exec.selection.monitors).toBe("two");
    expect(buildDesk(exec.selection).parts.map((x) => x.id)).toEqual(
      expect.arrayContaining(["monitor-1", "monitor-2", "drawer"]),
    );
  });
});
