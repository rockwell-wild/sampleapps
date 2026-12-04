import { describe, expect, it } from "vitest";
import { buildDesk } from "@/lib/desk/model";
import { ROOMS, SCENES, TONE, WALL_Z } from "@/lib/desk/scenes";
import { getProduct } from "@/lib/catalog";

const full = {
  size: "w180",
  top: "oak",
  frame: "black",
  monitors: "two",
  features: ["cable_tray", "power"],
  backboard: "slate",
  light: "led",
};
const part = (m: ReturnType<typeof buildDesk>, id: string) => m.parts.find((p) => p.id === id)!;

describe("desk model, scenes pass", () => {
  it("has a tall backboard, with the light bar inside it and in front", () => {
    const m = buildDesk(full);
    const board = part(m, "backboard");
    const bar = part(m, "light-bar");
    expect(board.size[1]).toBeGreaterThanOrEqual(0.7);
    const top = board.position[1] + board.size[1] / 2;
    const barTop = bar.position[1] + bar.size[1] / 2;
    expect(barTop).toBeLessThanOrEqual(top);
    // The bar's rear face touches the board's front face, so nothing can show from behind.
    const boardFront = board.position[2] + board.size[2] / 2;
    expect(bar.position[2] - bar.size[2] / 2).toBeCloseTo(boardFront, 5);
  });

  it("keeps the monitors unlit and puts the power module toward the back", () => {
    const m = buildDesk(full);
    expect(part(m, "monitor-1").unlit).toBe(true);
    expect(part(m, "monitor-2").unlit).toBe(true);
    expect(part(m, "top").unlit).toBeUndefined();
    expect(part(m, "power-module").position[2]).toBeLessThan(0);
  });

  it("changes width with the size, never height", () => {
    const heights = ["w120", "w150", "w180"].map((s) => buildDesk({ ...full, size: s }));
    expect(new Set(heights.map((m) => m.heightM)).size).toBe(1);
    expect(heights.map((m) => m.widthM)).toEqual([1.2, 1.5, 1.8]);
    const tops = heights.map((m) => part(m, "top").position[1]);
    expect(new Set(tops).size).toBe(1);
  });

  it("adds the chair and mat only when asked", () => {
    const none = buildDesk(full).parts.map((p) => p.id);
    expect(none.some((i) => i.startsWith("chair"))).toBe(false);
    expect(none).not.toContain("desk-mat");
    const both = buildDesk(full, { extras: { chair: "navy", mat: true } });
    expect(both.parts.map((p) => p.id)).toEqual(
      expect.arrayContaining(["chair-seat", "chair-back", "desk-mat"]),
    );
    expect(part(both, "chair-seat").color).toBe("#233a5e");
    expect(both.description).toMatch(/chair/);
    expect(both.description).toMatch(/mat/);
    // The chair sits on the user side, in front of the desk.
    expect(part(both, "chair-seat").position[2]).toBeGreaterThan(both.depthM / 2);
  });
});

describe("scenes and swatches", () => {
  it("offers light, dark and two rooms, each with a tone", () => {
    expect(SCENES.map((s) => s.id)).toEqual(["light", "dark", "office", "bedroom"]);
    for (const s of SCENES) expect(TONE[s.id].dim).toBeGreaterThan(0);
    for (const r of Object.values(ROOMS)) {
      expect(r.props.length).toBeGreaterThan(4);
      expect(new Set(r.props.map((p) => p.id)).size).toBe(r.props.length);
    }
  });

  it("gives every top, frame, backboard and chair colour a swatch", () => {
    const desk = getProduct("altis-desk")!;
    for (const id of ["top", "frame", "backboard"]) {
      const attr = desk.config!.attributes.find((a) => a.id === id)!;
      for (const o of attr.options) {
        if (id === "backboard" && o.id === "none") continue;
        expect(o.swatch, `${id}:${o.id}`).toMatch(/^#[0-9a-f]{6}$/i);
      }
    }
    const chair = getProduct("altis-chair")!.config!.attributes[0]!;
    for (const o of chair.options) expect(o.swatch).toMatch(/^#[0-9a-f]{6}$/i);
  });
});

describe("rooms are built without overlapping surfaces", () => {
  type Box = { id: string; min: number[]; max: number[] };
  const boxes = (room: "office" | "bedroom"): Box[] =>
    ROOMS[room].props
      .filter((p) => p.kind === "box")
      .map((p) => ({
        id: p.id,
        min: p.position.map((c, i) => c - p.size[i]! / 2),
        max: p.position.map((c, i) => c + p.size[i]! / 2),
      }));
  const overlap = (a: Box, b: Box, axis: number) =>
    [0, 1, 2]
      .filter((k) => k !== axis)
      .every((k) => Math.min(a.max[k]!, b.max[k]!) - Math.max(a.min[k]!, b.min[k]!) > 1e-4);

  for (const room of ["office", "bedroom"] as const) {
    it(`${room}: no two boxes share a face pointing the same way where they overlap`, () => {
      const bs = boxes(room);
      const clashes: string[] = [];
      for (let i = 0; i < bs.length; i++)
        for (let j = i + 1; j < bs.length; j++)
          for (const axis of [0, 1, 2])
            for (const side of ["min", "max"] as const)
              if (
                Math.abs(bs[i]![side][axis]! - bs[j]![side][axis]!) < 5e-4 &&
                overlap(bs[i]!, bs[j]!, axis)
              )
                clashes.push(`${bs[i]!.id} / ${bs[j]!.id} on ${"xyz"[axis]} ${side}`);
      expect(clashes).toEqual([]);
    });

    it(`${room}: nothing sits flush against the walls' planes`, () => {
      // The wall is at WALL_Z - 0.01. A box face within 1 mm of it would flicker.
      for (const b of boxes(room))
        expect(Math.abs(b.min[2]! - (WALL_Z - 0.01))).toBeGreaterThan(1e-3);
    });
  }
});
