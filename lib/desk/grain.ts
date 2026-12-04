/**
 * Wood grain as data: a list of streaks, deterministic for a given seed, that the 3D view paints
 * onto a small canvas texture. Light and dark values stay close to white so the material colour
 * (oak, walnut, birch) tints it, and the grain runs along the desk's width.
 */
export interface Streak {
  /** Position across the board, 0 to 1. */
  at: number;
  /** Thickness, as a share of the board's depth. */
  width: number;
  /** 0 (darkest) to 1 (lightest). */
  tone: number;
}

/** Small seeded generator (mulberry32), so a given top always has the same grain. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function grainStreaks(seed: number, count = 90): Streak[] {
  const rnd = seeded(seed);
  return Array.from({ length: count }, () => ({
    at: rnd(),
    width: 0.004 + rnd() * 0.02,
    tone: rnd(),
  }));
}

/** Tops that are wood. Laminates (white, graphite) stay plain. */
export const WOOD_TOPS: readonly string[] = ["oak", "walnut", "birch"];
