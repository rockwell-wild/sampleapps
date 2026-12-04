/**
 * Where the desk is shown. Pure data: the 3D canvas builds each room from these shapes, so there are
 * no model or texture files. The desk's back edge is near z = -0.37, so walls sit just behind it.
 *
 * Rule for this file: no two shapes share a plane. Anything that sits on something else is offset by
 * a few millimetres, which is what keeps surfaces from flickering through each other.
 */
export type SceneId = "light" | "dark" | "office" | "bedroom";

export const SCENES: ReadonlyArray<{ id: SceneId; label: string }> = [
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
  { id: "office", label: "Home office" },
  { id: "bedroom", label: "Bedroom" },
];

type V3 = readonly [number, number, number];

export interface Prop {
  id: string;
  /** cone: [radius at top, radius at bottom, height]. cylinder: [radius, height]. sphere: [radius]. */
  kind: "box" | "cylinder" | "cone" | "sphere";
  position: V3;
  /** box: [w, h, d]. */
  size: readonly number[];
  color: string;
  rotation?: V3;
  scale?: V3;
  /** Glass: drawn flat so it reads as bright, not shaded. */
  unlit?: boolean;
}

export interface Room {
  floor: string;
  wall: string;
  props: Prop[];
}

export const WALL_Z = -0.5;
export const LEFT_WALL_X = -3;
/** The back wall runs from the left wall outward. */
export const BACK_WALL = { x0: LEFT_WALL_X, x1: 6 } as const;

const box = (id: string, position: V3, size: V3, color: string, unlit = false): Prop => ({
  id,
  kind: "box",
  position,
  size,
  color,
  ...(unlit ? { unlit } : {}),
});

/** A window: frame bars around glass that sits just in front of the wall. */
function windowAt(prefix: string, cx: number, cy: number, w: number, h: number, glass: string) {
  const t = 0.05;
  const z = WALL_Z + 0.02;
  return [
    box(`${prefix}-glass`, [cx, cy, WALL_Z + 0.006], [w - t, h - t, 0.008], glass, true),
    box(`${prefix}-top`, [cx, cy + h / 2 - t / 2, z], [w, t, 0.04], "#f4f4f1"),
    box(`${prefix}-bottom`, [cx, cy - h / 2 + t / 2, z], [w, t, 0.04], "#f4f4f1"),
    box(`${prefix}-left`, [cx - w / 2 + t / 2, cy, z], [t, h - 2 * t, 0.04], "#f4f4f1"),
    box(`${prefix}-right`, [cx + w / 2 - t / 2, cy, z], [t, h - 2 * t, 0.04], "#f4f4f1"),
    box(`${prefix}-mullion`, [cx, cy, z], [0.025, h - 2 * t, 0.03], "#f4f4f1"),
    box(`${prefix}-sill`, [cx, cy - h / 2 - 0.015, WALL_Z + 0.05], [w + 0.1, 0.03, 0.1], "#ecece8"),
  ];
}

const BOOKS = ["#3f5f7d", "#a8553f", "#5b7a58", "#c9a24a", "#6b4f7a", "#d9d4c7", "#2f4858"];

/** An open bookcase: sides, shelves and a back, with rows of books of different widths and heights. */
function bookcase(cx: number, depth: number, width: number, height: number): Prop[] {
  const wood = "#7a5c43";
  const z = WALL_Z + depth / 2 + 0.01;
  const t = 0.03;
  const out: Prop[] = [
    box("case-left", [cx - width / 2 + t / 2, height / 2, z], [t, height, depth], wood),
    box("case-right", [cx + width / 2 - t / 2, height / 2, z], [t, height, depth], wood),
    box(
      "case-back",
      [cx, height / 2, WALL_Z + 0.015],
      [width - 2 * t, height - 0.04, 0.01],
      "#5e4733",
    ),
  ];
  const shelves = 5;
  const gap = (height - 0.06) / shelves;
  for (let s = 0; s <= shelves; s++)
    out.push(box(`shelf-${s}`, [cx, 0.03 + s * gap, z], [width - 2 * t, 0.03, depth - 0.02], wood));
  // Books on the lower four shelves; the top one is left for a few things to sit on.
  let n = 0;
  for (let s = 0; s < shelves - 1; s++) {
    let x = cx - width / 2 + t + 0.03;
    const limit = cx + width / 2 - t - 0.06;
    let k = 0;
    while (x < limit) {
      const bw = 0.03 + ((n * 7 + k * 3) % 4) * 0.01;
      const bh = 0.16 + ((n * 5 + k * 11) % 6) * 0.02;
      if (x + bw > limit) break;
      // Leave a gap in the middle of the second shelf for a small plant or object.
      if (!(s === 1 && x > cx - 0.08 && x < cx + 0.12)) {
        out.push(
          box(
            `book-${s}-${k}`,
            [x + bw / 2, 0.045 + s * gap + bh / 2 + 0.0025, z],
            [bw, bh, depth - 0.1],
            BOOKS[(n + k) % BOOKS.length]!,
          ),
        );
      }
      x += bw + 0.004;
      k++;
      n++;
    }
  }
  return out;
}

/** A snake plant: a tapered pot of soil with upright, pointed leaves fanning out. */
function plant(cx: number, cz: number): Prop[] {
  const out: Prop[] = [
    {
      id: "pot",
      kind: "cone",
      position: [cx, 0.16, cz],
      size: [0.16, 0.12, 0.32],
      color: "#e6dfd3",
    },
    {
      id: "soil",
      kind: "cylinder",
      position: [cx, 0.325, cz],
      size: [0.15, 0.01],
      color: "#3b2f27",
    },
  ];
  const greens = ["#3f7a4a", "#4d8a56", "#356a40", "#5a9a62"];
  const leaves = 9;
  for (let i = 0; i < leaves; i++) {
    const a = (i / leaves) * Math.PI * 2 + (i % 2) * 0.35;
    const r = 0.035 + (i % 3) * 0.018;
    const h = 0.45 + ((i * 5) % 4) * 0.1;
    const lean = 0.08 + (i % 3) * 0.07;
    out.push({
      id: `leaf-${i}`,
      kind: "cone",
      // The base of the leaf sits in the soil; it leans outward as it rises.
      position: [
        cx + Math.sin(a) * (r + (h / 2) * Math.sin(lean)),
        0.33 + (h / 2) * Math.cos(lean),
        cz + Math.cos(a) * (r + (h / 2) * Math.sin(lean)),
      ],
      size: [0.004, 0.028, h],
      color: greens[i % greens.length]!,
      rotation: [Math.cos(a) * lean, 0, -Math.sin(a) * lean],
    });
  }
  return out;
}

export const ROOMS: Record<"office" | "bedroom", Room> = {
  office: {
    floor: "#a98562",
    wall: "#dfe3e6",
    props: [
      box("rug", [0, 0.006, 0.55], [2.6, 0.012, 1.8], "#6f7f8f"),
      ...windowAt("window", 2.0, 1.65, 1.3, 1.1, "#cfe6ff"),
      // Art: a frame with the picture set slightly in front of it.
      box("art-frame", [-1.35, 1.8, WALL_Z + 0.015], [0.62, 0.47, 0.03], "#2f3338"),
      box("art", [-1.35, 1.8, WALL_Z + 0.032], [0.56, 0.41, 0.005], "#c9b48f"),
      ...bookcase(-2.2, 0.32, 1.0, 1.9).map((p) => ({ ...p, id: `bc-${p.id}` })),
      ...plant(1.5, -0.2),
    ],
  },
  bedroom: {
    floor: "#b79a7b",
    wall: "#b9c4d0",
    props: [
      box("rug", [0, 0.006, 0.6], [1.9, 0.012, 1.8], "#e8e1d6"),
      // Bed: headboard against the wall, frame and mattress in front of it.
      box("headboard", [2.3, 0.62, WALL_Z + 0.04], [1.64, 0.95, 0.06], "#7a634f"),
      box("bed-base", [2.3, 0.14, 0.6], [1.56, 0.28, 2.0], "#8a6f58"),
      box("mattress", [2.3, 0.37, 0.6], [1.5, 0.18, 1.94], "#f1efe9"),
      box("duvet", [2.3, 0.47, 0.905], [1.54, 0.05, 1.3], "#6f86a0"),
      box("duvet-fold", [2.3, 0.5, 0.3], [1.56, 0.04, 0.16], "#587089"),
      box("pillow-1", [1.92, 0.5, -0.2], [0.5, 0.1, 0.3], "#fbfaf7"),
      box("pillow-2", [2.68, 0.5, -0.2], [0.5, 0.1, 0.3], "#fbfaf7"),
      box("art-frame", [2.3, 1.78, WALL_Z + 0.015], [0.94, 0.64, 0.03], "#ece8e0"),
      box("art", [2.3, 1.78, WALL_Z + 0.032], [0.86, 0.56, 0.005], "#c9a79a"),
      // Nightstand with a drawer front and a knob, and a lamp.
      box("nightstand", [1.15, 0.23, -0.22], [0.36, 0.46, 0.3], "#8a6f58"),
      box("drawer-front", [1.15, 0.28, -0.065], [0.3, 0.14, 0.01], "#9a7d65"),
      {
        id: "knob",
        kind: "sphere",
        position: [1.15, 0.28, -0.052],
        size: [0.012],
        color: "#d9c9a3",
      },
      {
        id: "lamp-base",
        kind: "cylinder",
        position: [1.15, 0.56, -0.22],
        size: [0.035, 0.2],
        color: "#3a3f46",
      },
      {
        id: "lamp-shade",
        kind: "cone",
        position: [1.15, 0.74, -0.22],
        size: [0.07, 0.12, 0.17],
        color: "#f6e7c1",
      },
      // Window with curtains hung in front of it, on a rod.
      ...windowAt("window", -1.55, 1.55, 1.0, 1.3, "#d7ebff"),
      box("rod", [-1.55, 2.3, WALL_Z + 0.12], [1.5, 0.02, 0.02], "#3a3f46"),
      box("curtain-l", [-2.0, 1.28, WALL_Z + 0.12], [0.32, 2.0, 0.05], "#d9c9c0"),
      box("curtain-r", [-1.1, 1.28, WALL_Z + 0.12], [0.32, 2.0, 0.05], "#d9c9c0"),
      // Wardrobe: body with two door panels and handles in front.
      box("wardrobe", [-2.55, 1.0, WALL_Z + 0.26], [0.7, 2.0, 0.5], "#d8d2c8"),
      box("door-l", [-2.72, 1.0, WALL_Z + 0.515], [0.33, 1.9, 0.02], "#e4dfd5"),
      box("door-r", [-2.38, 1.0, WALL_Z + 0.515], [0.33, 1.9, 0.02], "#e4dfd5"),
      box("handle-l", [-2.58, 1.0, WALL_Z + 0.535], [0.015, 0.22, 0.02], "#8b8f94"),
      box("handle-r", [-2.52, 1.0, WALL_Z + 0.535], [0.015, 0.22, 0.02], "#8b8f94"),
    ],
  },
};

/** Lighting tone per scene: the colour of the room before the backboard light, and how bright it is. */
export const TONE: Record<SceneId, { day: string; mid: string; dim: number }> = {
  light: { day: "#eef1f5", mid: "#3f4a5c", dim: 1 },
  dark: { day: "#1c2128", mid: "#161a20", dim: 0.42 },
  office: { day: "#cfd5da", mid: "#3a4452", dim: 1 },
  bedroom: { day: "#a9b5c2", mid: "#38414f", dim: 0.85 },
};
