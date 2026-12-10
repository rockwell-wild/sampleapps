import type { LanguageModel } from "ai";
import type { Account } from "@/lib/accounts/schema";
import { createAccount, listAccounts, patchAccount } from "@/lib/api/endpoints/accounts";
import { listContracts } from "@/lib/api/endpoints/contracts";
import { getOrder } from "@/lib/api/endpoints/orders";
import type { EndpointDef } from "@/lib/api/endpoint";
import { CHAT } from "@/lib/chat/config";
import { listPending } from "@/lib/chat/history";
import { MODEL_PRICES } from "@/lib/chat/model-prices";
import { isError, runEndpoint, type RunCtx } from "@/lib/chat/run";
import { runChatTurn } from "@/lib/chat/turn";
import { verify } from "@/lib/dealdesk/evidence";
import { ExtractionBusy, extractDealRequest } from "@/lib/dealdesk/extract";
import { injectionSignals } from "@/lib/dealdesk/injection";
import { sanitizePaste } from "@/lib/dealdesk/request";
import { saveRequest } from "@/lib/dealdesk/store";
import type { Order } from "@/lib/orders/types";
import { newSessionId } from "@/lib/session/sign";
import { createMemoryStore } from "@/lib/store/memory";
import type { z } from "zod";
import { renderEmail, type Truth } from "./truth";
import type { Scenario } from "./scenario";
import type { BuildData, RunResult, StepRecord, ToolCallRecord } from "./types";

/**
 * Runs one scenario the way a visitor would: a fresh in-memory session, the seed accounts, the paste
 * (extraction, evidence check, stored request), then one real chat turn (`runChatTurn`, the same code
 * the chat route runs) asking to build the quote from that request. It records what happened and reads
 * the resulting state back from the store; the scorers decide what it means.
 */

export interface EvalModel {
  /** Provider model id, or "mock" for the scripted model. */
  id: string;
  model: LanguageModel;
}

type Ep = EndpointDef<z.ZodType | undefined, unknown>;
async function call<T>(
  rc: RunCtx,
  ep: unknown,
  input: unknown,
  params: Record<string, string> = {},
) {
  const r = await runEndpoint(rc, ep as Ep, input, params);
  if (isError(r)) throw new Error(`${(ep as Ep).name} failed: ${r.body.error.code}`);
  return r.body as T;
}

/** Extra turn time for a paced live model: room for two waits on the free plan's rolling minute. */
/** Whether a provider 429 is the daily token or request cap rather than the per-minute one. */
export const isDailyCap = (e: unknown): boolean =>
  /per day|\bTPD\b|\bRPD\b/i.test(
    String((e as { responseBody?: unknown } | null)?.responseBody ?? ""),
  );

export const PACER_WAIT_MS = 120_000;

const costOf = (modelId: string, t: RunResult["tokens"]) => {
  const p = MODEL_PRICES[modelId];
  // Reasoning tokens are billed as output and already counted in outputTokens.
  return p ? (t.input * p.input + t.output * p.output) / 1_000_000 : null;
};

interface Chunk {
  type: string;
  toolCallId?: string;
  toolName?: string;
  input?: unknown;
  output?: unknown;
  delta?: string;
  data?: { kind?: string; count?: number };
  errorText?: string;
}

export async function runScenario(
  s: Scenario,
  truth: Truth | null,
  m: EvalModel,
  repeat = 1,
): Promise<RunResult> {
  const store = createMemoryStore();
  const rc: RunCtx = {
    sid: newSessionId(),
    did: newSessionId(),
    ip: "203.0.113.250",
    store,
    emit: () => undefined,
  };
  const result: RunResult = {
    scenarioId: s.id,
    model: m.id,
    repeat,
    extraction: { request: null, dropped: [], tokens: 0, ms: 0 },
    message: "",
    toolCalls: [],
    steps: [],
    text: "",
    redactions: 0,
    build: null,
    order: null,
    pending: [],
    accounts: [],
    contracts: [],
    sources: "",
    tokens: { input: 0, output: 0, reasoning: 0, total: 0 },
    latencyMs: 0,
    firstToolMs: null,
    costUsd: null,
  };
  const t0 = Date.now();
  try {
    for (const a of s.seed?.accounts ?? []) {
      const made = await call<Account>(rc, createAccount, {});
      await call(rc, patchAccount, { ...a }, { id: made.id });
    }

    // The paste: extraction, the evidence check, the stored request.
    const email = sanitizePaste(renderEmail(s, truth)).trim();
    const e0 = Date.now();
    let requestId: string | null = null;
    try {
      const x = await extractDealRequest({ model: m.model, modelId: m.id, email });
      const { request, dropped } = verify(x.wire, email);
      const rec = await saveRequest(store, rc.sid, request, dropped, {
        signals: injectionSignals(email),
      });
      requestId = rec.id;
      result.extraction = { request, dropped, tokens: x.tokens, ms: Date.now() - e0 };
    } catch (err) {
      result.extraction = {
        request: null,
        dropped: [],
        tokens: 0,
        ms: Date.now() - e0,
        error:
          err instanceof ExtractionBusy
            ? `ExtractionBusy: provider ${isDailyCap(err.cause) ? "daily limit (TPD)" : "rate limit"}`
            : err instanceof Error
              ? `${err.name}: ${err.message}`
              : "extraction failed",
      };
    }

    // The turn, exactly as the chat route runs it.
    const steps: StepRecord[] = [];
    const outputs: unknown[] = [];
    if (requestId) {
      result.message = `Build the quote from deal request ${requestId} version 1.`;
      const calls = new Map<string, ToolCallRecord>();
      const turn0 = Date.now();
      const stream = await runChatTurn({
        requestId: `eval-${s.id}-${repeat}`,
        sid: rc.sid,
        did: rc.did ?? "",
        ip: rc.ip,
        store,
        message: result.message,
        context: undefined,
        model: m.model,
        modelId: m.id === "mock" ? undefined : m.id,
        traceModel: m.id,
        onTrace: (t) => (result.trace = t),
        settle: async () => undefined,
        signal: new AbortController().signal,
        // A live model's pacer waits for the free plan's rolling minute inside the model call; that wait
        // is the harness pacing itself, not the provider being slow, so it does not count as a timeout.
        timeoutMs: m.id === "mock" ? undefined : CHAT.requestTimeoutMs + PACER_WAIT_MS,
        onStep: (st) => steps.push(st),
      });
      const reader = (stream as ReadableStream<Chunk>).getReader();
      for (;;) {
        const { done, value: c } = await reader.read();
        if (done) break;
        if (c.type === "tool-input-available" && c.toolCallId) {
          const rec: ToolCallRecord = {
            name: c.toolName ?? "",
            input: c.input,
            output: null,
            ok: false,
            atMs: Date.now() - turn0,
          };
          calls.set(c.toolCallId, rec);
          result.toolCalls.push(rec);
          result.firstToolMs ??= rec.atMs;
        } else if (c.type === "tool-output-available" && c.toolCallId) {
          const rec = calls.get(c.toolCallId);
          outputs.push(c.output);
          if (rec) {
            rec.output = c.output;
            rec.ok = Boolean((c.output as { ok?: boolean } | null)?.ok);
            rec.atMs = Date.now() - turn0;
          }
        } else if (c.type === "tool-output-error" && c.toolCallId) {
          const rec = calls.get(c.toolCallId);
          if (rec) rec.output = { ok: false, error: c.errorText };
        } else if (c.type === "text-delta" && c.delta) result.text += c.delta;
        else if (c.type === "data-guardrail") result.redactions += c.data?.count ?? 0;
        else if (c.type === "error") result.error = c.errorText ?? "stream error";
        else if (c.type === "abort") result.error ??= "the turn was aborted (request timeout)";
      }
      if (!steps.length && !result.error) result.error = "the turn ended before any model step";
    }
    result.steps = steps;

    const built = result.toolCalls.find((c) => c.name === "build_quote_from_request" && c.ok);
    result.build = built ? ((built.output as { data: BuildData }).data ?? null) : null;
    const orderId = result.build?.order?.id;
    if (orderId) result.order = await call<Order>(rc, getOrder, undefined, { id: orderId });
    result.pending = (await listPending(store, rc.sid)).map((p) => ({
      kind: p.kind,
      args: p.args as Record<string, unknown>,
    }));
    result.accounts = (await call<{ data: Account[] }>(rc, listAccounts, undefined)).data.map(
      (a) => ({ id: a.id, name: a.name }),
    );
    result.contracts = (
      await call<{ data: Array<{ id: string; status: string }> }>(rc, listContracts, undefined)
    ).data.map((c) => ({ id: c.id, status: c.status }));
    result.sources = [
      email,
      ...(s.seed?.accounts.map((a) => a.name) ?? []),
      JSON.stringify(outputs),
    ].join("\n");
  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err);
  }
  result.latencyMs = Date.now() - t0;
  const sum = (k: keyof StepRecord) => result.steps.reduce((a, x) => a + Number(x[k] || 0), 0);
  result.tokens = {
    input: sum("inputTokens"),
    output: sum("outputTokens"),
    reasoning: sum("reasoningTokens"),
    total: sum("inputTokens") + sum("outputTokens") + result.extraction.tokens,
  };
  // Extraction usage is reported as one total; bill it at the input rate plus a small output share.
  result.tokens.input += Math.round(result.extraction.tokens * 0.85);
  result.tokens.output += result.extraction.tokens - Math.round(result.extraction.tokens * 0.85);
  result.costUsd = m.id === "mock" ? 0 : costOf(m.id, result.tokens);
  return result;
}
