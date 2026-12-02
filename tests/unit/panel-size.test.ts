import { describe, expect, it } from "vitest";
import {
  clampSize,
  DEFAULT_SIZE,
  maxSize,
  MIN_PANEL,
  resizeByKey,
  sizeFromPointer,
} from "@/lib/api/panel-size";

const vp = { w: 1200, h: 800 };

describe("panel sizing", () => {
  it("clamps to the minimum and to 70% of the viewport along the docked axis", () => {
    expect(clampSize("bottom", 10, vp)).toBe(MIN_PANEL);
    expect(clampSize("bottom", 9999, vp)).toBe(560); // 70% of 800
    expect(clampSize("right", 9999, vp)).toBe(840); // 70% of 1200
    expect(clampSize("bottom", 333.4, vp)).toBe(333);
  });
  it("never goes below the minimum even in a tiny viewport", () => {
    expect(clampSize("bottom", 100, { w: 300, h: 200 })).toBe(MIN_PANEL);
    expect(maxSize("bottom", { w: 300, h: 200 })).toBe(MIN_PANEL);
  });
  it("falls back to the default for non-numbers", () => {
    expect(clampSize("bottom", Number.NaN, vp)).toBe(DEFAULT_SIZE.bottom);
    expect(clampSize("right", Number.NaN, vp)).toBe(DEFAULT_SIZE.right);
  });
  it("keyboard: the panel grows away from its docked edge", () => {
    expect(resizeByKey("bottom", 300, "ArrowUp", false, vp)).toBe(324);
    expect(resizeByKey("bottom", 300, "ArrowDown", false, vp)).toBe(276);
    expect(resizeByKey("right", 300, "ArrowLeft", false, vp)).toBe(324);
    expect(resizeByKey("right", 300, "ArrowRight", false, vp)).toBe(276);
    expect(resizeByKey("bottom", 300, "ArrowUp", true, vp)).toBe(396);
  });
  it("keyboard: Home and End jump to the limits; other keys and wrong-axis arrows do nothing", () => {
    expect(resizeByKey("bottom", 300, "Home", false, vp)).toBe(MIN_PANEL);
    expect(resizeByKey("bottom", 300, "End", false, vp)).toBe(560);
    expect(resizeByKey("bottom", 300, "ArrowLeft", false, vp)).toBeNull();
    expect(resizeByKey("right", 300, "ArrowUp", false, vp)).toBeNull();
    expect(resizeByKey("bottom", 300, "a", false, vp)).toBeNull();
  });
  it("keyboard resizing stays within bounds", () => {
    expect(resizeByKey("bottom", MIN_PANEL, "ArrowDown", true, vp)).toBe(MIN_PANEL);
    expect(resizeByKey("bottom", 560, "ArrowUp", true, vp)).toBe(560);
  });
  it("pointer: size is the distance from the pointer to the docked edge", () => {
    expect(sizeFromPointer("bottom", { x: 0, y: 500 }, vp)).toBe(300);
    expect(sizeFromPointer("right", { x: 800, y: 0 }, vp)).toBe(400);
    expect(sizeFromPointer("bottom", { x: 0, y: 790 }, vp)).toBe(MIN_PANEL);
    expect(sizeFromPointer("bottom", { x: 0, y: 0 }, vp)).toBe(560);
  });
});
