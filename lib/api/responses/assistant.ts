import "@/lib/zod-config";
import { z } from "zod";
import { GUARDRAIL_KINDS } from "@/lib/chat/trace";
import type { ChatUIMessage } from "@/lib/chat/types";
import { dealRequestSchema } from "@/lib/dealdesk/request";
import { CURRENCIES } from "@/lib/money";
import { isoTime, named } from "./kit";

/* The assistant (status, history, run traces, pending actions) and the deal desk. */

/* API calls as the API panel shows them */

const apiLogEvent = named(
  "ApiLogEvent",
  z.strictObject({
    id: z.string().describe("The request id."),
    at: z.number().describe("When the request started, epoch milliseconds."),
    method: z.string(),
    path: z.string().describe("Path and query."),
    status: z.number().int(),
    latencyMs: z.number().describe("Total time as the caller saw it."),
    serverMs: z.number().optional().describe("Time in the server handler, when known."),
    source: z.enum(["ui", "chatbot"]),
    request: z.unknown(),
    response: z.unknown(),
  }),
  "One API call, as the API panel shows it. Bodies may be clipped.",
);

/* Status and history */

export const chatStatus = named(
  "ChatStatus",
  z.strictObject({
    enabled: z.boolean(),
    configured: z.boolean().describe("A model is configured (a provider key, or the mock model)."),
    budget: z.enum(["ok", "low", "exhausted"]).describe("The day's shared token budget."),
    messagesLeft: z.number().int().describe("Messages this session can still send today."),
    limits: z.strictObject({
      maxMessageChars: z.number().int(),
      messagesPerSession: z.number().int(),
    }),
  }),
  "Whether the assistant can answer, so the UI can explain instead of failing.",
);

const runMeta = named(
  "RunMeta",
  z.strictObject({
    runId: z.string(),
    toolCalls: z.number().int(),
    tokens: z.number().int(),
    costUsd: z.number().nullable(),
    latencyMs: z.number(),
  }),
  "The summary an assistant message carries for its cost line and run link.",
);
/**
 * The AI SDK owns this format and its part union, so the document names the part kinds and the type
 * comes from the SDK. Only `type` is checked here.
 */
const uiPart = z
  .looseObject({ type: z.string() })
  .describe(
    'An AI SDK UI message part: "text" (with `text`), "step-start", "tool-<name>" (with `toolCallId`, `state`, `input` and `output`), or "data-<name>".',
  ) as unknown as z.ZodType<ChatUIMessage["parts"][number]>;

export const chatMessages = z.strictObject({
  messages: z.array(
    named(
      "ChatMessage",
      z.strictObject({
        id: z.string(),
        role: z.enum(["system", "user", "assistant"]),
        metadata: runMeta.optional(),
        parts: z.array(uiPart),
      }),
      "One message as the AI SDK UI message format stores it.",
    ),
  ),
});

/* Run traces */

export const runTrace = named(
  "RunTrace",
  z.strictObject({
    version: z.literal(1),
    id: z.string(),
    model: z.string().describe('The provider model id, or "mock" for the scripted model.'),
    startedAt: isoTime,
    steps: z.array(
      z.strictObject({
        index: z.number().int(),
        finishReason: z.string(),
        inputTokens: z.number().int(),
        outputTokens: z.number().int(),
        reasoningTokens: z.number().int(),
        latencyMs: z.number(),
        costUsd: z.number().nullable().describe("List-price estimate; null for an unpriced model."),
        toolCalls: z.array(
          z.strictObject({
            id: z.string(),
            name: z.string(),
            args: z.unknown().describe("The arguments, after the tool's own validation."),
            result: z.unknown().describe("The tool's output, clipped."),
            status: z.enum(["ok", "error", "refused", "awaiting_confirmation"]),
            code: z.string().optional(),
            latencyMs: z.number(),
            api: z.array(apiLogEvent),
          }),
        ),
      }),
    ),
    totals: z.strictObject({
      latencyMs: z.number(),
      inputTokens: z.number().int(),
      outputTokens: z.number().int(),
      reasoningTokens: z.number().int(),
      totalTokens: z.number().int(),
      toolCalls: z.number().int(),
      costUsd: z.number().nullable(),
    }),
    guardrails: z.array(
      z.strictObject({
        kind: z.enum(GUARDRAIL_KINDS),
        detail: z.string(),
        toolCallId: z.string().optional(),
      }),
    ),
    error: z
      .string()
      .optional()
      .describe("The friendly error the visitor saw, if the turn failed."),
    compacted: z.boolean().optional(),
  }),
  "One assistant turn: each model step, its tool calls and the API calls they made. No prompt text.",
);

/* Pending actions */

const chatCard = named(
  "ChatCard",
  z.strictObject({
    kind: z.enum([
      "account",
      "order",
      "contract",
      "asset",
      "amendment",
      "quote",
      "catalog",
      "report",
      "dashboard",
      "object",
    ]),
    id: z.string().optional(),
    title: z.string(),
    subtitle: z.string().optional(),
    status: z.string().optional(),
    facts: z.array(z.string()).optional(),
    href: z.string().optional(),
    redline: z
      .strictObject({ before: z.string(), after: z.string(), changeId: z.string() })
      .optional(),
  }),
  "A record shown inline in the chat.",
);
export const chatAction = named(
  "ChatAction",
  z.strictObject({
    id: z.string(),
    kind: z.enum(["sign", "amend_terms", "amend_lines", "invite_reviewer", "adjust_pricing"]),
    status: z.enum(["pending", "confirmed", "cancelled", "expired", "failed"]),
    summary: z.string(),
    facts: z.array(z.string()),
    expiresAt: isoTime,
    card: chatCard.optional(),
    error: z.strictObject({ code: z.string(), message: z.string() }).optional(),
  }),
  "An action the assistant proposed. Only the visitor can confirm it.",
);
export const chatDecision = z.strictObject({
  action: chatAction,
  events: z.array(apiLogEvent).describe("The API calls a confirmed action made; none on cancel."),
});

/* Deal desk */

export const dealRequestView = named(
  "DealRequestView",
  z.strictObject({
    id: z.string(),
    version: z.number().int(),
    source: z.enum(["extracted", "edited", "agent"]),
    expiresAt: isoTime,
    request: named("DealRequest", dealRequestSchema, "A deal request, structured from an email."),
    dropped: z
      .array(
        z.strictObject({
          field: z.string(),
          reason: z.enum([
            "no_quote",
            "quote_too_long",
            "quote_not_in_email",
            "value_not_in_quote",
            "invalid",
          ]),
        }),
      )
      .describe("Fields the evidence check removed at extraction."),
    summary: z.array(z.string()).describe("The request in plain lines, for the review card."),
  }),
  "A saved deal request and its review summary.",
);

/* A connected agent's hand-off to a person (lib/dealdesk/handoff.ts) */

const handoffOutcome = z.strictObject({
  percent: z.number().describe("The flat discount this outcome is for, in percent."),
  net: z.string().describe("Order net, formatted from the engine's figure."),
  margin: z.string().nullable(),
  path: z.enum(["none", "review", "approval"]),
  label: z.string(),
  reasons: z.array(z.string()),
});

export const handoffView = named(
  "HandoffView",
  z.strictObject({
    id: z.string(),
    status: z.enum(["open", "applied"]),
    expiresAt: isoTime,
    order: z.strictObject({
      id: z.string(),
      number: z.string(),
      account: z.string(),
      currency: z.enum(CURRENCIES),
      /** False once the order has a contract: pricing is locked. */
      editable: z.boolean(),
      lines: z.array(
        z.strictObject({
          product: z.string(),
          qty: z.number().int(),
          termMonths: z.number().int(),
          discountPercent: z.number(),
          net: z.string(),
        }),
      ),
    }),
    asks: z.array(z.string()),
    explanation: z.string(),
    limits: z.strictObject({ approvalAbovePercent: z.number(), maxPercent: z.number() }),
    suggestedPercent: z.number().nullable(),
    current: handoffOutcome,
    preview: handoffOutcome.nullable(),
    applied: z.strictObject({ percent: z.number(), at: isoTime }).nullable(),
  }),
);

export const handoffOpened = z.strictObject({ orderId: z.string() });
