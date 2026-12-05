import "@/lib/zod-config";
import { z } from "zod";
import { MAX_POINTS, MAX_STROKES, PAD_H, PAD_W } from "./signature-geometry";

export * from "./signature-geometry";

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
