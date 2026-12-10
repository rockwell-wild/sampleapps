import {
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  type InferUIMessageChunk,
  isStepCount,
  streamText,
  toUIMessageStream,
} from "ai";
import { KEYWORD_ONLY, selectTools } from "@/lib/chat/tool-select";
import { requestIdFrom } from "@/lib/api/request-id";
import { countMessage, messagesLeft } from "@/lib/api/endpoints/chat";
import { CHAT, chatProviderOptions, modelId } from "@/lib/chat/config";
import { contextLine } from "@/lib/chat/context";
import { admit, Refusal } from "@/lib/chat/guard";
import { plainDashesStream } from "@/lib/chat/plain-dashes";
import { loadHistory, saveHistory, trimHistory } from "@/lib/chat/history";
import { getChatModel } from "@/lib/chat/model";
import { SYSTEM_PROMPT } from "@/lib/chat/system-prompt";
import { awaitsConfirmation } from "@/lib/chat/pending-lock";
import { buildTools } from "@/lib/chat/tools";
import { ensureAnswerText } from "@/lib/chat/turn-end";
import type { ChatUIMessage } from "@/lib/chat/types";
import { otherMethods } from "@/lib/api/routes";

export const maxDuration = 60;

/** Only POST is served here; every other method gets the API's JSON 405 with `Allow`. */
export const { GET, HEAD, PUT, PATCH, DELETE, OPTIONS } = otherMethods(["POST"]);

const HEADERS = { "cache-control": "no-store" } as const;

/** The server-side count of messages a session has left today, sent as soon as a turn is accepted. */
export const MESSAGES_LEFT_HEADER = "x-chat-messages-left";

const refusalResponse = (r: Refusal, requestId: string) =>
  Response.json(
    { error: { code: r.code, message: r.message, requestId, details: r.details } },
    { status: r.status, headers: { ...HEADERS, "x-request-id": requestId, ...r.headers } },
  );

/** Never leak provider errors, prompts or keys to the browser. */
const friendly = (e: unknown): string => {
  const status =
    (e as { statusCode?: number; status?: number } | null)?.statusCode ??
    (e as { status?: number } | null)?.status;
  if (status === 429) {
    // Groq's free plan: per-minute and per-day caps. Match on the provider body only to pick our own wording.
    const body = String((e as { responseBody?: unknown } | null)?.responseBody ?? "");
    return /per day|\bTPD\b|\bRPD\b/i.test(body)
      ? "The model provider's free daily limit is reached. The assistant is back after it resets (UTC midnight)."
      : "The model provider's free per-minute limit was reached. Wait a minute, then send again.";
  }
  return "Something went wrong with the assistant. Please try again.";
};

const stepTokens = (s: { usage?: { totalTokens?: number } }) => s.usage?.totalTokens ?? 0;

export async function POST(req: Request): Promise<Response> {
  const requestId = requestIdFrom(req.headers);
  let admitted: Awaited<ReturnType<typeof admit>>;
  try {
    admitted = await admit(req, requestId);
  } catch (e) {
    if (e instanceof Refusal) return refusalResponse(e, requestId);
    console.error("[chat] admit failed", {
      requestId,
      error: e instanceof Error ? e.name : "unknown",
    });
    return Response.json(
      { error: { code: "internal_error", message: "Internal error", requestId } },
      { status: 500, headers: { ...HEADERS, "x-request-id": requestId } },
    );
  }
  const { ip, sid, did, store, message, context, reservation } = admitted;

  try {
    const sent = await countMessage(store, sid);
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
    const activeTools = selectTools(userTexts, recentTools);

    const model = await getChatModel();
    let used = 0;
    let toolCalls = 0;
    let steps = 0;
    const settle = () => reservation.settle(Math.max(used, 1));
    // A client that disconnects mid-stream must not keep its reservation counted against the budget.
    req.signal.addEventListener("abort", () => void settle().catch(() => undefined), {
      once: true,
    });

    const stream = createUIMessageStream<ChatUIMessage>({
      originalMessages: all,
      onError: friendly,
      onEnd: async ({ messages }) => {
        await saveHistory(store, sid, messages as ChatUIMessage[]);
        await settle();
        // Metadata only: never the prompt, the messages or any record text.
        console.info("[chat] turn", { requestId, tokens: used, toolCalls, steps });
      },
      execute: async ({ writer }) => {
        const counter = { n: 0 };
        let limitSent = false;
        const tools = buildTools(
          {
            sid,
            did,
            ip,
            store,
            emit: (e) => writer.write({ type: "data-apilog", data: e, transient: true }),
          },
          counter,
        );
        const result = streamText({
          model,
          // The page line is built only from validated, closed-format values (see lib/chat/context.ts).
          instructions: [SYSTEM_PROMPT, contextLine(context)].filter(Boolean).join("\n\n"),
          messages: await convertToModelMessages(windowed, { tools }),
          tools,
          // No signal means every tool except the keyword-only ones, to keep the request small.
          activeTools: (activeTools ??
            Object.keys(tools).filter((n) => !KEYWORD_ONLY.includes(n))) as never,
          // At most 8 tool calls (each is a step) plus one step to write the answer.
          stopWhen: [
            isStepCount(CHAT.maxToolCallsPerTurn + 1),
            ({ steps }) =>
              steps.reduce((a, s) => a + stepTokens(s as never), 0) >= CHAT.turnTokenCap,
          ],
          // Once a tool has asked the visitor to confirm something, the model may only write: no tool
          // can build on an action that has not happened. The pending-action lock is the backstop.
          prepareStep: ({ steps }) =>
            awaitsConfirmation(steps as never)
              ? { toolChoice: "none", activeTools: [] }
              : undefined,
          maxOutputTokens: CHAT.maxOutputTokens,
          providerOptions: chatProviderOptions(modelId()),
          temperature: 0.2,
          abortSignal: AbortSignal.any([req.signal, AbortSignal.timeout(CHAT.requestTimeoutMs)]),
          onStepEnd: (step) => {
            used += stepTokens(step as never);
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
          // Replace the SDK's default error logging: only the status, never provider text or prompts.
          onError: ({ error }) => {
            console.error("[chat] provider error", {
              requestId,
              status: (error as { statusCode?: number })?.statusCode ?? null,
            });
          },
          onEnd: async () => {
            toolCalls = counter.n;
            await settle();
          },
        });
        const ui: ReadableStream<InferUIMessageChunk<ChatUIMessage>> = toUIMessageStream({
          stream: result.stream,
          onError: friendly,
        });
        writer.merge(
          ui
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

    return createUIMessageStreamResponse({
      stream,
      headers: {
        ...HEADERS,
        "x-request-id": requestId,
        [MESSAGES_LEFT_HEADER]: String(messagesLeft(sent)),
      },
    });
  } catch (e) {
    await reservation.settle(0).catch(() => undefined);
    console.error("[chat] failed before streaming", {
      requestId,
      error: e instanceof Error ? e.name : "unknown",
    });
    return Response.json(
      { error: { code: "chat_failed", message: friendly(e), requestId } },
      { status: 500, headers: { ...HEADERS, "x-request-id": requestId } },
    );
  }
}
