/**
 * Where the desk is shown. Pure data: the 3D canvas builds each room from these boxes, so there are
 * no model or texture files. The desk's back edge is near z = -0.37, so walls sit just behind it.
 */
export type SceneId = "light" | "dark" | "office" | "bedroom";

export const SCENES: ReadonlyArray<{ id: SceneId; label: string }> = [
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
  { id: "office", label: "Home office" },
  { id: "bedroom", label: "Bedroom" },
];

export interface Prop {
  id: string;
  kind: "box" | "cylinder" | "sphere";
  position: readonly [number, number, number];
  /** box: [w, h, d]. cylinder: [radius, height]. sphere: [radius]. */
  size: readonly number[];
  color: string;
  /** Glass and screens: drawn flat so they read as bright, not shaded. */
  unlit?: boolean;
}

export interface Room {
  floor: string;
  wall: string;
  /** What shows past the walls. */
  backdrop: string;
  props: Prop[];
}

export const WALL_Z = -0.5;
export const LEFT_WALL_X = -3;

const box = (
  id: string,
  position: Prop["position"],
  size: [number, number, number],
  color: string,
  unlit = false,
): Prop => ({ id, kind: "box", position, size, color, ...(unlit ? { unlit } : {}) });

export const ROOMS: Record<"office" | "bedroom", Room> = {
  office: {
    floor: "#a98562",
    wall: "#dfe3e6",
    backdrop: "#cfd5da",
    props: [
      box("rug", [0, 0.006, 0.5], [2.6, 0.012, 1.8], "#6f7f8f"),
      box("window-frame", [2.0, 1.65, WALL_Z + 0.015], [1.3, 1.1, 0.03], "#f4f4f1"),
      box("window-glass", [2.0, 1.65, WALL_Z + 0.032], [1.2, 1.0, 0.01], "#cfe6ff", true),
      box("art", [-1.45, 1.75, WALL_Z + 0.012], [0.6, 0.45, 0.024], "#c9b48f"),
      box("shelf", [-2.2, 0.9, WALL_Z + 0.16], [1.0, 1.8, 0.32], "#7a5c43"),
      box("books-1", [-2.2, 0.55, WALL_Z + 0.2], [0.82, 0.28, 0.22], "#3f5f7d"),
      box("books-2", [-2.2, 0.95, WALL_Z + 0.2], [0.82, 0.28, 0.22], "#a8553f"),
      box("books-3", [-2.2, 1.35, WALL_Z + 0.2], [0.82, 0.28, 0.22], "#5b7a58"),
      {
        id: "pot",
        kind: "cylinder",
        position: [1.45, 0.14, -0.2],
        size: [0.13, 0.28],
        color: "#e9e4dc",
      },
      { id: "plant", kind: "sphere", position: [1.45, 0.52, -0.2], size: [0.24], color: "#4d7a4f" },
    ],
  },
  bedroom: {
    floor: "#b79a7b",
    wall: "#b9c4d0",
    backdrop: "#a9b5c2",
    props: [
      box("rug", [0, 0.006, 0.55], [2.6, 0.012, 1.8], "#e8e1d6"),
      box("bed-base", [2.3, 0.15, 0.5], [1.5, 0.3, 2.0], "#8a6f58"),
      box("mattress", [2.3, 0.4, 0.5], [1.46, 0.2, 1.96], "#f1efe9"),
      box("blanket", [2.3, 0.52, 0.95], [1.48, 0.06, 1.1], "#6f86a0"),
      box("headboard", [2.3, 0.7, WALL_Z + 0.06], [1.6, 1.0, 0.08], "#7a634f"),
      box("pillow-1", [1.95, 0.55, -0.28], [0.5, 0.12, 0.3], "#fbfaf7"),
      box("pillow-2", [2.65, 0.55, -0.28], [0.5, 0.12, 0.3], "#fbfaf7"),
      box("bed-art", [2.3, 1.75, WALL_Z + 0.012], [0.9, 0.6, 0.024], "#c9a79a"),
      box("nightstand", [1.17, 0.23, -0.24], [0.34, 0.46, 0.3], "#8a6f58"),
      {
        id: "lamp-base",
        kind: "cylinder",
        position: [1.17, 0.56, -0.24],
        size: [0.03, 0.2],
        color: "#3a3f46",
      },
      {
        id: "lamp-shade",
        kind: "cylinder",
        position: [1.17, 0.74, -0.24],
        size: [0.1, 0.15],
        color: "#f6e7c1",
      },
      box("curtain-l", [-1.9, 1.5, WALL_Z + 0.03], [0.5, 2.2, 0.05], "#d9c9c0"),
      box("curtain-r", [-1.2, 1.5, WALL_Z + 0.03], [0.5, 2.2, 0.05], "#d9c9c0"),
      box("window-glass", [-1.55, 1.5, WALL_Z + 0.008], [0.9, 1.3, 0.01], "#d7ebff", true),
      box("wardrobe", [-2.4, 1.0, WALL_Z + 0.25], [0.8, 2.0, 0.5], "#d8d2c8"),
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
