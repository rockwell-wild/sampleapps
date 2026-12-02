import type { Selection } from "@/lib/rules";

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
}

export interface DeskModel {
  widthM: number;
  depthM: number;
  heightM: number;
  parts: DeskPart[];
  /** Plain-text description for assistive tech. */
  description: string;
}

export const SIZE_M = { w120: 1.2, w150: 1.5, w180: 1.8 } as const;
export const TOP_COLORS = { oak: "#c79a62", walnut: "#5a3825", white: "#f1f1ee" } as const;
export const FRAME_COLORS = { black: "#20242a", silver: "#b9c0c8", white: "#f4f4f2" } as const;
const TOP_LABEL = { oak: "oak", walnut: "walnut", white: "white laminate" } as const;
const ACCESSORY_LABEL = {
  none: "no accessory",
  cable_tray: "cable tray",
  monitor_arm: "monitor arm",
  drawer: "under-desk drawer",
} as const;

type SizeId = keyof typeof SIZE_M;
type TopId = keyof typeof TOP_COLORS;
type FrameId = keyof typeof FRAME_COLORS;
type AccessoryId = keyof typeof ACCESSORY_LABEL;

function one(sel: Selection, key: string): string | undefined {
  const v = sel[key];
  return Array.isArray(v) ? v[0] : v;
}

const has = <T extends object>(o: T, k: string | undefined): k is keyof T & string =>
  k !== undefined && k in o;

export const DEFAULT_DESK = {
  size: "w150",
  top: "oak",
  frame: "black",
  accessory: "none",
} as const;

export function buildDesk(selection: Selection): DeskModel {
  const sizeId: SizeId = has(SIZE_M, one(selection, "size"))
    ? (one(selection, "size") as SizeId)
    : DEFAULT_DESK.size;
  const topId: TopId = has(TOP_COLORS, one(selection, "top"))
    ? (one(selection, "top") as TopId)
    : DEFAULT_DESK.top;
  const frameId: FrameId = has(FRAME_COLORS, one(selection, "frame"))
    ? (one(selection, "frame") as FrameId)
    : DEFAULT_DESK.frame;
  const accId: AccessoryId = has(ACCESSORY_LABEL, one(selection, "accessory"))
    ? (one(selection, "accessory") as AccessoryId)
    : DEFAULT_DESK.accessory;

  const w = SIZE_M[sizeId];
  const d = 0.75;
  const h = 1.05; // standing height
  const topT = 0.03;
  const topY = h - topT / 2;
  const frame = FRAME_COLORS[frameId];
  const legX = w / 2 - 0.16;

  const parts: DeskPart[] = [
    {
      id: "top",
      kind: "box",
      position: [0, topY, 0],
      size: [w, topT, d],
      color: TOP_COLORS[topId],
      metalness: 0,
      roughness: 0.65,
    },
    // Two columns with floor feet, joined by a cross rail under the top.
    {
      id: "column-l",
      kind: "box",
      position: [-legX, (h - topT) / 2, 0],
      size: [0.07, h - topT, 0.07],
      color: frame,
      metalness: 0.4,
      roughness: 0.45,
    },
    {
      id: "column-r",
      kind: "box",
      position: [legX, (h - topT) / 2, 0],
      size: [0.07, h - topT, 0.07],
      color: frame,
      metalness: 0.4,
      roughness: 0.45,
    },
    {
      id: "foot-l",
      kind: "box",
      position: [-legX, 0.02, 0],
      size: [0.07, 0.04, 0.68],
      color: frame,
      metalness: 0.4,
      roughness: 0.45,
    },
    {
      id: "foot-r",
      kind: "box",
      position: [legX, 0.02, 0],
      size: [0.07, 0.04, 0.68],
      color: frame,
      metalness: 0.4,
      roughness: 0.45,
    },
    {
      id: "rail",
      kind: "box",
      position: [0, h - topT - 0.04, 0],
      size: [2 * legX, 0.05, 0.05],
      color: frame,
      metalness: 0.4,
      roughness: 0.45,
    },
  ];

  const dark = "#2a2f36";
  const underTop = h - topT;
  if (accId === "cable_tray") {
    parts.push({
      id: "cable-tray",
      kind: "box",
      position: [0, underTop - 0.11, -d / 2 + 0.1],
      size: [Math.min(0.9, w * 0.6), 0.05, 0.14],
      color: dark,
      metalness: 0.2,
      roughness: 0.6,
    });
  } else if (accId === "monitor_arm") {
    const x = w / 2 - 0.3;
    parts.push(
      {
        id: "arm-pole",
        kind: "cylinder",
        position: [x, h + 0.2, -d / 2 + 0.05],
        size: [0.02, 0.4, 0.02],
        color: dark,
        metalness: 0.5,
        roughness: 0.4,
      },
      {
        id: "arm-beam",
        kind: "box",
        position: [x - 0.12, h + 0.4, -d / 2 + 0.1],
        size: [0.3, 0.025, 0.04],
        color: dark,
        metalness: 0.5,
        roughness: 0.4,
      },
      {
        id: "monitor",
        kind: "box",
        position: [x - 0.25, h + 0.52, -d / 2 + 0.14],
        size: [0.62, 0.36, 0.025],
        color: "#0f1318",
        metalness: 0.1,
        roughness: 0.3,
      },
    );
  } else if (accId === "drawer") {
    parts.push({
      id: "drawer",
      kind: "box",
      position: [w / 2 - 0.45, underTop - 0.11, 0.05],
      size: [0.4, 0.14, 0.5],
      color: "#4a515b",
      metalness: 0.2,
      roughness: 0.55,
    });
  }

  const cm = Math.round(w * 100);
  return {
    widthM: w,
    depthM: d,
    heightM: h,
    parts,
    description: `Standing desk, ${cm} centimetre ${TOP_LABEL[topId]} top, ${frameId} frame, ${ACCESSORY_LABEL[accId]}.`,
  };
}
