import type { UIMessageChunk } from "ai";
import { EMPTY_ANSWER_TEXT, summarizeTurn, type ToolEvent } from "./turn-summary";
import type { ToolOutput } from "./types";

export { EMPTY_ANSWER_TEXT };

export interface EmptyTurnInfo {
  /** The finish reason of the turn, when the stream reported one. */
  finishReason: string | null;
  /** How many tool calls the turn made. */
  toolCalls: number;
}

/**
 * Makes a turn without a closing message impossible. A turn can end without the assistant telling the
 * visitor anything for several reasons: the final step ran out of output tokens while reasoning
 * (finishReason "length"), the provider closed the stream without writing, or the step or token cap
 * stopped the loop right after a tool call (finishReason "tool-calls"; any text in that step was written
 * before the tools ran, so it is not an answer). In every one of those the visitor would see tool cards
 * and then nothing, or a sentence like "Now I will sign it" that never happened.
 *
 * This transform passes every chunk through unchanged, notes each tool call and its result, and just
 * before the turn's `finish` chunk (or at the end of a stream that has none) adds a text part written by
 * `summarizeTurn` from those results: what was done, what is waiting for confirmation, what was refused
 * and why. Errors and aborts are left alone: they already reach the visitor as an error. Because it sits
 * in the UI message stream, the summary is saved in the conversation history like any other text.
 */
export function ensureAnswerText<C extends { type: string }>(
  onEmpty?: (info: EmptyTurnInfo) => void,
): TransformStream<C, C> {
  let stepHasText = false;
  let failed = false;
  let finished = false;
  const calls = new Map<string, ToolEvent>();

  const fallback = (
    controller: TransformStreamDefaultController<C>,
    finishReason: string | null,
  ) => {
    const events = [...calls.values()];
    onEmpty?.({ finishReason, toolCalls: events.length });
    const id = "turn-summary";
    const text = summarizeTurn(events, { limitHit: finishReason === "tool-calls" });
    // The chunks are the plain text part of the UI message stream protocol, valid for any message type.
    const parts: UIMessageChunk[] = [
      { type: "text-start", id },
      { type: "text-delta", id, delta: text },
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
        case "tool-input-available":
          calls.set(chunk.toolCallId, { name: chunk.toolName });
          break;
        case "tool-output-available": {
          const e = calls.get(chunk.toolCallId);
          if (e) e.output = chunk.output as ToolOutput;
          break;
        }
        case "tool-output-error": {
          const e = calls.get(chunk.toolCallId);
          if (e) e.errorText = chunk.errorText;
          break;
        }
        case "error":
        case "abort":
          failed = true;
          break;
        case "finish": {
          finished = true;
          const reason = "finishReason" in chunk ? (chunk.finishReason ?? null) : null;
          if (!failed && (!stepHasText || reason === "tool-calls")) fallback(controller, reason);
          break;
        }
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
