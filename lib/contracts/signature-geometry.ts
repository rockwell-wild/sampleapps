/**
 * The drawing pad's geometry and how strokes become SVG, with no validation code: the signature
 * panels and pad import this, so contract pages do not need zod. `signature-mark.ts` holds the schema.
 */

/** Logical size of the drawing pad. Stored points are integers inside this box. */
export const PAD_W = 480;
export const PAD_H = 160;
export const MAX_STROKES = 40;
export const MAX_POINTS = 3000;

export type Strokes = Array<Array<[number, number]>>;

/** SVG path data for a set of strokes (single points become dots). Built from numbers only. */
export function strokesToPath(strokes: Strokes): string {
  return strokes
    .map((s) => {
      const [first, ...rest] = s;
      if (!first) return "";
      if (rest.length === 0) return `M${first[0]} ${first[1]}l0.1 0`;
      return `M${first[0]} ${first[1]}` + rest.map(([x, y]) => `L${x} ${y}`).join("");
    })
    .join("");
}
