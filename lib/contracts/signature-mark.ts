import "@/lib/zod-config";
import { z } from "zod";

/** Logical size of the drawing pad. Stored points are integers inside this box. */
export const PAD_W = 480;
export const PAD_H = 160;
export const MAX_STROKES = 40;
export const MAX_POINTS = 3000;

const pt = z.tuple([z.number().int().min(0).max(PAD_W), z.number().int().min(0).max(PAD_H)]);

/**
 * A signature mark. A drawn mark is vector strokes (never an uploaded image or SVG), so nothing
 * user-controlled is ever interpreted as markup and the stored size is bounded.
 */
export const signatureMarkSchema = z
  .discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("typed") }),
    z.strictObject({
      kind: z.literal("drawn"),
      strokes: z.array(z.array(pt).min(1).max(MAX_POINTS)).min(1).max(MAX_STROKES),
    }),
  ])
  .superRefine((m, ctx) => {
    if (m.kind === "drawn" && m.strokes.reduce((n, s) => n + s.length, 0) > MAX_POINTS) {
      ctx.addIssue({ code: "custom", message: `At most ${MAX_POINTS} points` });
    }
  });

export type SignatureMark = z.infer<typeof signatureMarkSchema>;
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
