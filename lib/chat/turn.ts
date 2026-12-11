import "server-only";
import {
  convertToModelMessages,
  createUIMessageStream,
  type InferUIMessageChunk,
  isStepCount,
  type LanguageModel,
  streamText,
  toUIMessageStream,
} from "ai";
import type { Store } from "@/lib/store";
import { KEYWORD_ONLY, PASTE_TOOLS, isPasteTurn, selectTools } from "./tool-select";
import { CHAT, chatProviderOptions, modelId } from "./config";
import { contextLine, type PageContext } from "./context";
import { plainDashesStream } from "./plain-dashes";
import { priceProvenanceStream, seedPools } from "./price-provenance";
import { loadHistory, saveHistory, trimHistory } from "./history";
import { PASTE_PROMPT, SYSTEM_PROMPT } from "./system-prompt";
import { awaitsConfirmation } from "./pending-lock";
import { buildTools } from "./tools";
import type { RunTrace } from "./trace";
import { TraceRecorder } from "./trace-recorder";
import { saveTrace } from "./trace-store";
import { ensureAnswerText } from "./turn-end";
import type { ChatUIMessage } from "./types";

/**
 * One assistant turn: load the server-held history, run the model with the tools, stream the answer and
 * save the history. The HTTP route (`app/api/chat/route.ts`) admits the request and turns the result into
 * a response; anything else that needs a real turn (the eval harness) calls this the same way.
 */

/**
 * The provider's own error. The AI SDK retries 429 and 5xx answers and, once retries run out, throws a
 * RetryError whose own fields carry no status: what the provider said is its `lastError`.
 */
const providerError = (e: unknown): unknown =>
  (e as { lastError?: unknown } | null)?.lastError ?? e;

/** The provider's HTTP status, or null when the call failed without an answer (network, abort). */
export const providerStatus = (e: unknown): number | null => {
  const p = providerError(e) as { statusCode?: number; status?: number } | null;
  return p?.statusCode ?? p?.status ?? null;
};

/** Never leak provider errors, prompts or keys to the browser. */
export const friendly = (e: unknown): string => {
  if (providerStatus(e) === 429) {
    // Groq's free plan: per-minute and per-day caps. Match on the provider body only to pick our own wording.
    const body = String(
      (providerError(e) as { responseBody?: unknown } | null)?.responseBody ?? "",
    );
    return /per day|\bTPD\b|\bRPD\b/i.test(body)
      ? "The model provider's free daily limit is reached. The assistant is back after it resets (UTC midnight)."
      : "The model provider's free per-minute limit was reached. Wait a minute, then send again.";
  }
  return "Something went wrong with the assistant. Please try again.";
};

const stepTokens = (s: { usage?: { totalTokens?: number } }) => s.usage?.totalTokens ?? 0;

export interface TurnInput {
  requestId: string;
  sid: string;
  did: string;
  ip: string;
  store: Store;
  /** The visitor's new message, already validated. */
  message: string;
  context: PageContext | undefined;
  model: LanguageModel;
  /** Settles the turn's token reservation with real usage. Called at most once by this module per event. */
  settle: (usedTokens: number) => Promise<void>;
  /** Aborts the turn (the client went away). */
  signal: AbortSignal;
  /** The provider model id, for provider options. Defaults to the configured chat model. */
  modelId?: string;
  /**
   * The turn's request timeout. Defaults to `CHAT.requestTimeoutMs`. The eval harness gives a paced
   * free-plan model longer, because its pacer waits for the rolling minute inside the model call.
   */
  timeoutMs?: number;
  /** The model id recorded in the run trace and priced, when it differs (the scripted model is "mock"). */
  traceModel?: string;
  /** Hears the finished run trace (the eval harness). The trace is also saved with the session. */
  onTrace?: (t: RunTrace) => void;
  /** Hears each step's finish reason, token counts and duration (the eval harness). Metadata only. */
  onStep?: (s: {
    finishReason: string;
    inputTokens: number;
    outputTokens: number;
    reasoningTokens: number;
    ms: number;
  }) => void;
}

export type TurnStream = ReadableStream<InferUIMessageChunk<ChatUIMessage>>;

/**
 * Runs one turn and returns its UI message stream. Rejects before streaming (for example when the history
 * cannot be read); the caller settles the reservation in that case.
 */
export async function runChatTurn(input: TurnInput): Promise<TurnStream> {
  const { requestId, sid, did, ip, store, message, context, model } = input;
  const history = await loadHistory(store, sid);
  const userMessage: ChatUIMessage = {
    id: crypto.randomUUID(),
    role: "user",
    parts: [{ type: "text", text: message }],
  };
  const all = trimHistory([...history, userMessage]);
  // Only the recent window is replayed to the model; it always starts with a user turn.
  let windowed = all.slice(-CHAT.historyWindow);
  while (windowed.length && windowed[0]!.role !== "user") windowed = windowed.slice(1);

  const userTexts = windowed
    .filter((m) => m.role === "user")
    .map((m) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join(" "));
  const recentTools = windowed.flatMap((m) =>
    m.parts.flatMap((p) => (p.type.startsWith("tool-") ? [p.type.slice(5)] : [])),
  );
  // A paste turn sends the short prompt and two tools: every step re-sends both, and on the free plan the
  // tokens per step decide how many scenarios and visitors fit in a minute and a day.
  const paste = isPasteTurn(message);
  const activeTools = paste ? PASTE_TOOLS : selectTools(userTexts, recentTools);

  let used = 0;
  let toolCalls = 0;
  let redacted = 0;
  let stepStart = Date.now();
  let steps = 0;
  const trace = new TraceRecorder(input.traceModel ?? input.modelId ?? modelId(), { store, sid });
  const settle = () => input.settle(Math.max(used, 1));
  // A client that disconnects mid-stream must not keep its reservation counted against the budget.
  input.signal.addEventListener("abort", () => void settle().catch(() => undefined), {
    once: true,
  });

  return createUIMessageStream<ChatUIMessage>({
    originalMessages: all,
    onError: (e) => {
      const m = friendly(e);
      trace.fail(m);
      return m;
    },
    onEnd: async ({ messages }) => {
      const run = trace.finish();
      // A turn that failed before its finish part still links to its trace once the history is reloaded.
      const last = (messages as ChatUIMessage[]).at(-1);
      if (last?.role === "assistant" && !last.metadata) last.metadata = trace.meta();
      await saveHistory(store, sid, messages as ChatUIMessage[]);
      await saveTrace(store, sid, run).catch((e: unknown) =>
        console.warn("[chat] run trace not saved", {
          requestId,
          error: e instanceof Error ? e.name : "unknown",
        }),
      );
      input.onTrace?.(run);
      await settle();
      // Metadata only: never the prompt, the messages or any record text.
      console.info("[chat] turn", { requestId, tokens: used, toolCalls, steps, redacted });
    },
    execute: async ({ writer }) => {
      const counter = { n: 0 };
      let limitSent = false;
      const tools = trace.wrapTools(
        buildTools(
          {
            sid,
            did,
            ip,
            store,
            emit: (e) => {
              writer.write({ type: "data-apilog", data: e, transient: true });
              trace.api(e);
            },
          },
          counter,
        ),
      );
      const result = streamText({
        model,
        // The page line is built only from validated, closed-format values (see lib/chat/context.ts).
        instructions: [paste ? PASTE_PROMPT : SYSTEM_PROMPT, contextLine(context)]
          .filter(Boolean)
          .join("\n\n"),
        messages: await convertToModelMessages(windowed, { tools }),
        tools,
        // No signal means every tool except the keyword-only ones, to keep the request small.
        activeTools: (activeTools ??
          Object.keys(tools).filter((n) => !KEYWORD_ONLY.includes(n))) as never,
        // At most 8 tool calls (each is a step) plus one step to write the answer.
        stopWhen: [
          isStepCount(CHAT.maxToolCallsPerTurn + 1),
          ({ steps }) => steps.reduce((a, s) => a + stepTokens(s as never), 0) >= CHAT.turnTokenCap,
        ],
        // Once a tool has asked the visitor to confirm something, the model may only write: no tool
        // can build on an action that has not happened. The pending-action lock is the backstop.
        prepareStep: ({ steps }) =>
          awaitsConfirmation(steps as never) ? { toolChoice: "none", activeTools: [] } : undefined,
        maxOutputTokens: CHAT.maxOutputTokens,
        providerOptions: chatProviderOptions(input.modelId ?? modelId()),
        temperature: 0.2,
        abortSignal: AbortSignal.any([
          input.signal,
          AbortSignal.timeout(input.timeoutMs ?? CHAT.requestTimeoutMs),
        ]),
        onStepEnd: (step) => {
          used += stepTokens(step as never);
          trace.step(step as never);
          toolCalls = counter.n;
          steps += 1;
          // Metadata only, never prompts or output: why each step stopped and what its tokens went to.
          const u = step.usage as
            | {
                inputTokens?: number;
                outputTokens?: number;
                outputTokenDetails?: { reasoningTokens?: number };
              }
            | undefined;
          input.onStep?.({
            finishReason: String(step.finishReason),
            inputTokens: u?.inputTokens ?? 0,
            outputTokens: u?.outputTokens ?? 0,
            reasoningTokens: u?.outputTokenDetails?.reasoningTokens ?? 0,
            ms: Date.now() - stepStart,
          });
          stepStart = Date.now();
          console.info("[chat] step", {
            requestId,
            step: steps,
            finishReason: step.finishReason,
            inputTokens: u?.inputTokens ?? null,
            outputTokens: u?.outputTokens ?? null,
            reasoningTokens: u?.outputTokenDetails?.reasoningTokens ?? null,
            hadText: Boolean((step as { text?: string }).text?.trim()),
          });
          // Tell the visitor when this message was cut short by a per-turn cap.
          const kind =
            used >= CHAT.turnTokenCap
              ? "turn"
              : toolCalls >= CHAT.maxToolCallsPerTurn
                ? "tools"
                : null;
          if (kind && !limitSent) {
            limitSent = true;
            writer.write({ type: "data-limit", data: { kind }, transient: true });
          }
        },
        // Replace the SDK's default error logging: the status and the SDK's error class, never provider
        // text or prompts.
        onError: ({ error }) => {
          console.error("[chat] provider error", {
            requestId,
            status: providerStatus(error),
            error: (error as { name?: unknown } | null)?.name ?? typeof error,
            retries: (error as { errors?: unknown[] } | null)?.errors?.length ?? 0,
          });
        },
        onEnd: async () => {
          toolCalls = counter.n;
          await settle();
        },
      });
      const ui: TurnStream = toUIMessageStream({
        stream: result.stream,
        onError: (e) => {
          const m = friendly(e);
          trace.fail(m);
          return m;
        },
        // The run id and its summary ride on the message, for the cost line and the "View run" link.
        messageMetadata: ({ part }) => (part.type === "finish" ? trace.meta() : undefined),
      });
      writer.merge(
        ui
          // First, so every later stage (and the saved history) sees the answer as the visitor does.
          .pipeThrough(
            priceProvenanceStream<InferUIMessageChunk<ChatUIMessage>>(seedPools(windowed), (n) => {
              redacted += n;
              trace.amountsNotVerified(n);
              writer.write({
                type: "data-guardrail",
                data: { kind: "amount_not_verified", count: n },
                transient: true,
              });
            }),
          )
          .pipeThrough(
            ensureAnswerText<InferUIMessageChunk<ChatUIMessage>>(({ finishReason, toolCalls }) =>
              console.warn("[chat] turn ended without a closing message; server summary added", {
                requestId,
                finishReason,
                steps,
                toolCalls,
              }),
            ),
          )
          .pipeThrough(plainDashesStream<InferUIMessageChunk<ChatUIMessage>>()),
      );
    },
  });
}
