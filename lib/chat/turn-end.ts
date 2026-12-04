import type { UIMessageChunk } from "ai";

/** Shown when a turn ends without the assistant having written anything for the visitor. */
export const EMPTY_ANSWER_TEXT = "I ran out of room before answering. Try a narrower question.";

export interface EmptyTurnInfo {
  /** The finish reason of the turn, when the stream reported one. */
  finishReason: string | null;
}

/**
 * Makes a silent turn impossible. A turn can end with no assistant text for several reasons: the final
 * step ran out of output tokens while reasoning (finishReason "length"), the step or token cap stopped
 * the loop right after a tool call, or the provider closed the stream without writing anything. In every
 * one of those the visitor would see tool chips and then nothing. This stream transform passes every chunk
 * through unchanged and, just before the turn's `finish` chunk (or at the end of a stream that has none),
 * adds a short plain-language text part if the final step wrote no text. Errors and aborts are left alone:
 * they already reach the visitor as an error. Because it sits in the UI message stream, the fallback is
 * saved in the conversation history like any other assistant text.
 */
export function ensureAnswerText<C extends { type: string }>(
  onEmpty?: (info: EmptyTurnInfo) => void,
): TransformStream<C, C> {
  let stepHasText = false;
  let failed = false;
  let finished = false;

  const fallback = (
    controller: TransformStreamDefaultController<C>,
    finishReason: string | null,
  ) => {
    onEmpty?.({ finishReason });
    const id = "empty-turn-fallback";
    // The chunks are the plain text part of the UI message stream protocol, valid for any message type.
    const parts: UIMessageChunk[] = [
      { type: "text-start", id },
      { type: "text-delta", id, delta: EMPTY_ANSWER_TEXT },
      { type: "text-end", id },
    ];
    for (const part of parts) controller.enqueue(part as unknown as C);
  };

  return new TransformStream<C, C>({
    transform(raw, controller) {
      const chunk = raw as unknown as UIMessageChunk;
      switch (chunk.type) {
        case "start-step":
          stepHasText = false;
          break;
        case "text-delta":
          if (chunk.delta.trim()) stepHasText = true;
          break;
        case "error":
        case "abort":
          failed = true;
          break;
        case "finish":
          finished = true;
          if (!failed && !stepHasText)
            fallback(controller, "finishReason" in chunk ? (chunk.finishReason ?? null) : null);
          break;
        default:
          break;
      }
      controller.enqueue(raw);
    },
    flush(controller) {
      // A stream that ended without any finish chunk: still never leave the visitor with nothing.
      if (!finished && !failed && !stepHasText) fallback(controller, null);
    },
  });
}
