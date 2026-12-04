import type { Selection } from "@/lib/rules";
import { WOOD_TOPS } from "./grain";

/**
 * Procedural desk model. Pure data: the 3D scene and the static SVG fallback both render
 * from this same parts list, so they can never disagree. Units are metres, y is up, the desk
 * is centred on x = 0, z = 0 with the user side at +z.
 */

export type Vec3 = readonly [number, number, number];

export interface DeskPart {
  id: string;
  kind: "box" | "cylinder";
  position: Vec3;
  /** box: [width, height, depth]. cylinder: [radius, height, radius]. */
  size: Vec3;
  color: string;
  /** Roughly "how shiny": 0 matte to 1 mirror. */
  metalness: number;
  roughness: number;
  /** Set on the light bar only: its colour while lit. The scene and the SVG both read it. */
  glow?: string;
  /** Anti-glare screens: drawn flat, never lit by the backboard light or anything else. */
  unlit?: boolean;
  /** Wood tops only: the 3D view paints a grain texture. The SVG ignores it. */
  grain?: string;
}

/** Things from the "Complete the setup" bundle that sit with the desk in the preview. */
export interface DeskExtras {
  /** Chair colour id (see FRAME_COLORS), or null for no chair. */
  chair?: string | null;
  mat?: boolean;
}

export interface DeskModel {
  widthM: number;
  depthM: number;
  heightM: number;
  parts: DeskPart[];
  /** Present when the backboard light is selected. `on` is the viewer's preview state. */
  light: { on: boolean; color: string } | null;
  /** Plain-text description for assistive tech. */
  description: string;
}

export const SIZE_M = { w120: 1.2, w150: 1.5, w180: 1.8 } as const;
export const TOP_COLORS = {
  oak: "#c79a62",
  walnut: "#5a3825",
  white: "#f1f1ee",
  birch: "#e4d2ab",
  graphite: "#3b3f45",
} as const;
export const FRAME_COLORS = {
  black: "#20242a",
  silver: "#b9c0c8",
  white: "#f4f4f2",
  navy: "#233a5e",
  sage: "#7c9a86",
} as const;
export const BACKBOARD_COLORS = { slate: "#46515e", sand: "#cdb99a", sage: "#8da58b" } as const;
export const LIGHT_COLOR = "#ffe7a8";
const TOP_LABEL = {
  oak: "oak",
  walnut: "walnut",
  white: "white laminate",
  birch: "birch",
  graphite: "graphite",
} as const;
const MONITOR_COUNT = { none: 0, one: 1, two: 2 } as const;
const FEATURE_LABEL = {
  cable_tray: "cable tray",
  power: "built-in power",
  drawer: "under-desk drawer",
} as const;

type SizeId = keyof typeof SIZE_M;
type TopId = keyof typeof TOP_COLORS;
type FrameId = keyof typeof FRAME_COLORS;
type MonitorId = keyof typeof MONITOR_COUNT;
type FeatureId = keyof typeof FEATURE_LABEL;
type BackboardId = keyof typeof BACKBOARD_COLORS;

function one(sel: Selection, key: string): string | undefined {
  const v = sel[key];
  return Array.isArray(v) ? v[0] : v;
}
function many(sel: Selection, key: string): string[] {
  const v = sel[key];
  return v === undefined ? [] : Array.isArray(v) ? v : [v];
}

const has = <T extends object>(o: T, k: string | undefined): k is keyof T & string =>
  k !== undefined && k in o;

export const DEFAULT_DESK = {
  size: "w150",
  top: "oak",
  frame: "black",
  monitors: "none",
  features: [] as string[],
  backboard: "none",
  light: "none",
} as const;

const list = (xs: string[]) =>
  xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`;

export function buildDesk(
  selection: Selection,
  view: { lightOn?: boolean; extras?: DeskExtras } = {},
): DeskModel {
  const sizeId: SizeId = has(SIZE_M, one(selection, "size"))
    ? (one(selection, "size") as SizeId)
    : DEFAULT_DESK.size;
  const topId: TopId = has(TOP_COLORS, one(selection, "top"))
    ? (one(selection, "top") as TopId)
    : DEFAULT_DESK.top;
  const frameId: FrameId = has(FRAME_COLORS, one(selection, "frame"))
    ? (one(selection, "frame") as FrameId)
    : DEFAULT_DESK.frame;
  const monitorId: MonitorId = has(MONITOR_COUNT, one(selection, "monitors"))
    ? (one(selection, "monitors") as MonitorId)
    : DEFAULT_DESK.monitors;
  const features = many(selection, "features").filter((f): f is FeatureId => f in FEATURE_LABEL);
  const backboardId: BackboardId | null = has(BACKBOARD_COLORS, one(selection, "backboard"))
    ? (one(selection, "backboard") as BackboardId)
    : null;
  // The light is mounted on the backboard, so it needs one.
  const hasLight = backboardId !== null && one(selection, "light") === "led";
  const lightOn = hasLight && view.lightOn !== false;

  const w = SIZE_M[sizeId];
  const d = 0.75;
  const h = 1.05; // standing height
  const topT = 0.03;
  const topY = h - topT / 2;
  const frame = FRAME_COLORS[frameId];
  const legX = w / 2 - 0.16;
  const backZ = -d / 2 + 0.02;

  const part = (
    id: string,
    position: Vec3,
    size: Vec3,
    color: string,
    metalness = 0.2,
    roughness = 0.6,
    kind: DeskPart["kind"] = "box",
  ): DeskPart => ({ id, kind, position, size, color, metalness, roughness });

  const parts: DeskPart[] = [
    {
      ...part("top", [0, topY, 0], [w, topT, d], TOP_COLORS[topId], 0, 0.65),
      ...(WOOD_TOPS.includes(topId) ? { grain: topId } : {}),
    },
    // Two columns with floor feet, joined by a cross rail under the top.
    part("column-l", [-legX, (h - topT) / 2, 0], [0.07, h - topT, 0.07], frame, 0.4, 0.45),
    part("column-r", [legX, (h - topT) / 2, 0], [0.07, h - topT, 0.07], frame, 0.4, 0.45),
    part("foot-l", [-legX, 0.02, 0], [0.07, 0.04, 0.68], frame, 0.4, 0.45),
    part("foot-r", [legX, 0.02, 0], [0.07, 0.04, 0.68], frame, 0.4, 0.45),
    part("rail", [0, h - topT - 0.04, 0], [2 * legX, 0.05, 0.05], frame, 0.4, 0.45),
  ];

  const dark = "#2a2f36";
  const BOARD_H = 0.7;
  const underTop = h - topT;

  if (backboardId) {
    parts.push(
      part(
        "backboard",
        [0, h + BOARD_H / 2, backZ],
        [w - 0.08, BOARD_H, 0.03],
        BACKBOARD_COLORS[backboardId],
        0,
        0.9,
      ),
    );
  }
  if (hasLight) {
    const bar = part(
      "light-bar",
      // On the board's front face, just under its top edge, so nothing shows from behind.
      [0, h + BOARD_H - 0.04, backZ + 0.0225],
      [(w - 0.08) * 0.8, 0.022, 0.015],
      lightOn ? LIGHT_COLOR : "#c3c8cf",
      0.1,
      lightOn ? 0.3 : 0.5,
    );
    bar.glow = LIGHT_COLOR;
    parts.push(bar);
  }

  // Monitors on one centred arm. Two sit side by side, each on its own beam.
  const count = MONITOR_COUNT[monitorId];
  if (count > 0) {
    const armZ = backboardId ? backZ + 0.07 : -d / 2 + 0.06;
    parts.push(part("arm-pole", [0, h + 0.2, armZ], [0.02, 0.4, 0.02], dark, 0.5, 0.4, "cylinder"));
    const xs = count === 1 ? [0] : [-0.34, 0.34];
    xs.forEach((x, i) => {
      const n = count === 1 ? "" : `-${i + 1}`;
      if (x !== 0)
        parts.push(
          part(
            `arm-beam${n}`,
            [x / 2, h + 0.3, armZ + 0.02],
            [Math.abs(x), 0.025, 0.04],
            dark,
            0.5,
            0.4,
          ),
        );
      const screen = part(
        `monitor${n}`,
        [x, h + 0.34, armZ + 0.07],
        [0.62, 0.36, 0.025],
        "#0f1318",
        0,
        0.7,
      );
      screen.unlit = true;
      parts.push(screen);
    });
    if (count === 1)
      parts.push(part("arm-beam", [0, h + 0.3, armZ + 0.02], [0.04, 0.025, 0.04], dark, 0.5, 0.4));
  }

  if (features.includes("cable_tray")) {
    parts.push(
      part(
        "cable-tray",
        [0, underTop - 0.11, -d / 2 + 0.1],
        [Math.min(0.9, w * 0.6), 0.05, 0.14],
        dark,
        0.2,
        0.6,
      ),
    );
  }
  if (features.includes("power")) {
    // A flush power module at the back of the top, off to the right, where cables drop to the tray.
    const x = w / 2 - 0.22;
    const pz = -d / 2 + 0.12;
    parts.push(
      part("power-module", [x, h + 0.008, pz], [0.2, 0.016, 0.09], "#14181d", 0.3, 0.5),
      part("power-socket-1", [x - 0.05, h + 0.018, pz], [0.04, 0.006, 0.04], "#e8ebef", 0, 0.4),
      part("power-socket-2", [x + 0.01, h + 0.018, pz], [0.04, 0.006, 0.04], "#e8ebef", 0, 0.4),
      part("power-usb", [x + 0.07, h + 0.018, pz], [0.025, 0.006, 0.02], "#4aa3ff", 0, 0.4),
    );
  }
  if (features.includes("drawer")) {
    parts.push(
      part("drawer", [w / 2 - 0.45, underTop - 0.11, 0.05], [0.4, 0.14, 0.5], "#4a515b", 0.2, 0.55),
    );
  }

  const extrasIn = view.extras ?? {};
  const chairColor =
    extrasIn.chair != null && has(FRAME_COLORS, extrasIn.chair)
      ? FRAME_COLORS[extrasIn.chair]
      : extrasIn.chair != null
        ? FRAME_COLORS.black
        : null;
  if (extrasIn.mat) {
    parts.push(
      part(
        "desk-mat",
        [0, h + 0.002, 0.06],
        [Math.min(0.8, w - 0.3), 0.004, 0.36],
        "#2b2f36",
        0,
        0.95,
      ),
    );
  }
  if (chairColor) {
    const cz = d / 2 + 0.42;
    parts.push(
      part("chair-seat", [0, 0.52, cz], [0.5, 0.08, 0.5], chairColor, 0.1, 0.8),
      part("chair-back", [0, 0.86, cz + 0.22], [0.48, 0.55, 0.07], chairColor, 0.1, 0.8),
      part("chair-column", [0, 0.27, cz], [0.03, 0.42, 0.03], "#3a3f46", 0.6, 0.4, "cylinder"),
      part("chair-base-1", [0, 0.04, cz], [0.62, 0.04, 0.06], "#3a3f46", 0.6, 0.4),
      part("chair-base-2", [0, 0.04, cz], [0.06, 0.04, 0.62], "#3a3f46", 0.6, 0.4),
      part("chair-arm-l", [-0.27, 0.68, cz], [0.05, 0.04, 0.34], "#3a3f46", 0.3, 0.6),
      part("chair-arm-r", [0.27, 0.68, cz], [0.05, 0.04, 0.34], "#3a3f46", 0.3, 0.6),
    );
  }

  const cm = Math.round(w * 100);
  const extras = [
    count === 0 ? "" : count === 1 ? "one monitor" : "two monitors",
    ...features.map((f) => FEATURE_LABEL[f]),
    backboardId ? `${backboardId} backboard` : "",
    hasLight ? `backboard light ${lightOn ? "on" : "off"}` : "",
    chairColor ? "an office chair" : "",
    extrasIn.mat ? "a desk mat" : "",
  ].filter(Boolean);
  return {
    widthM: w,
    depthM: d,
    heightM: h,
    parts,
    light: hasLight ? { on: lightOn, color: LIGHT_COLOR } : null,
    description: `Standing desk, ${cm} centimetre ${TOP_LABEL[topId]} top, ${frameId} frame${extras.length ? `, ${list(extras)}` : ", no extras"}.`,
  };
}
