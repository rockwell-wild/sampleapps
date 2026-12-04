/** The assistant never writes em dashes. The prompt says so; this makes it true even when the model slips. */
const EM = /\s*\u2014\s*/g;
const EN = /\u2013/g;

export const plainDashes = (s: string) => s.replace(EM, ", ").replace(EN, "-");

/** Rewrites text deltas in a UI message stream. Other chunks pass through untouched. */
export function plainDashesStream<C extends { type: string }>(): TransformStream<C, C> {
  return new TransformStream<C, C>({
    transform(chunk, controller) {
      const c = chunk as C & { delta?: unknown };
      if (c.type === "text-delta" && typeof c.delta === "string")
        controller.enqueue({ ...c, delta: plainDashes(c.delta) });
      else controller.enqueue(chunk);
    },
  });
}
