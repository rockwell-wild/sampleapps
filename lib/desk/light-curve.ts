/**
 * The backboard light's motion, as pure functions so it can be tested and tuned without a GPU.
 *
 * A real LED bar does not blink. It warms up and the room answers. So one eased value, `level` (0 to 1),
 * drives everything: the bar's glow and colour temperature, the wash it throws on the backboard and the
 * desk, and the room dimming around it. Switching on takes a little over a second and settles softly;
 * switching off is quicker, because turning a light off should feel immediate.
 */
export const ON_SECONDS = 1.15;
export const OFF_SECONDS = 0.55;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
export const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Advance the raw progress (0 to 1) toward `target` by `dt` seconds. Instant when `reduced`. */
export function step(raw: number, target: 0 | 1, dt: number, reduced: boolean): number {
  if (reduced) return target;
  const secs = target === 1 ? ON_SECONDS : OFF_SECONDS;
  const next = raw + (target === 1 ? dt : -dt) / secs;
  return target === 1 ? Math.min(1, next) : Math.max(0, next);
}

/** Eased level for a raw progress value. On eases in and out; off eases out. */
export const levelOf = (raw: number, rising: boolean) =>
  rising ? easeInOutCubic(raw) : easeOutCubic(raw);

/** Everything the scene needs for a given level. All smooth, all 0 at level 0. */
export function lightAt(level: number) {
  return {
    /** Emissive strength of the bar. */
    glow: 2.4 * level,
    /** Colour temperature of the bar: starts a warm amber, settles to the final warm white. */
    warmth: smoothstep(0.05, 0.75, level),
    /** Strength of the two point lights near the bar. */
    point: 2.2 * level,
    /** Opacity of the wash on the backboard and the pool of light on the desk. */
    wash: 0.6 * level,
    /** How far the room has dimmed: 0 daylight, 1 dusk. Leads the glow slightly so the bar "arrives" in the dark. */
    dusk: smoothstep(0, 0.85, level),
    ambient: lerp(0.9, 0.4, smoothstep(0, 0.85, level)),
    key: lerp(1.6, 0.32, smoothstep(0, 0.85, level)),
    fill: lerp(0.5, 0.12, smoothstep(0, 0.85, level)),
    grid: lerp(1, 0.3, smoothstep(0, 0.85, level)),
  };
}
