import "server-only";
import { z } from "zod";
import type { EndpointDef } from "@/lib/api/endpoint";
import { ApiError } from "@/lib/api/errors";
import { CHAT } from "../config";
import { putPending, type PendingAction } from "../history";
import { refusalFor } from "../read";
import { hctx, isError, runEndpoint, runEndpointAll, type RunCtx } from "../run";
import { loadAccess } from "@/lib/access/enforce";
import { safeText } from "../summarize";
import type { ChatCard, PendingCard, ToolOutput } from "../types";
import { newId } from "@/lib/data/records";

const id = (prefix: string) =>
  z.string().regex(new RegExp(`^${prefix}_[a-z0-9]{8}$`), `Expected an id like ${prefix}_xxxxxxxx`);
export const asId = {
  account: id("acc"),
  order: id("ord"),
  contract: id("ctr"),
  asset: id("ast"),
  amendment: id("amd"),
};

export type Body = Record<string, unknown>;

export interface Counter {
  n: number;
}

/**
 * What every tool module shares, made once per turn: result helpers, the per-turn call cap and safety
 * net (`guarded`), handler calls (`call`, `callAll`, `step`), the pre-confirmation access check
 * (`refusedFor`) and the pending confirmation store (`pendingOutput`).
 */
export function makeKit(rc: RunCtx, counter: Counter) {
  const ok = (data: unknown, card?: ChatCard, status = 200): ToolOutput => ({
    ok: true,
    status,
    data,
    card,
  });
  const err = (status: number, code: string, message: string, details?: unknown): ToolOutput => ({
    ok: false,
    status,
    error: { code, message, details },
  });

  /** Max tool calls per turn, and a safety net so a failing tool cannot break the stream. */
  const guarded =
    <I>(fn: (input: I) => Promise<ToolOutput>) =>
    async (input: I): Promise<ToolOutput> => {
      if (counter.n >= CHAT.maxToolCallsPerTurn)
        return err(
          429,
          "tool_limit",
          `At most ${CHAT.maxToolCallsPerTurn} tool calls per message. Ask again to continue.`,
        );
      counter.n += 1;
      try {
        return await fn(input);
      } catch (e) {
        // A refusal from an access check (403) or a handler rule reaches the model as that error.
        if (e instanceof ApiError) return err(e.status, e.code, e.message);
        return err(500, "tool_error", "That tool failed unexpectedly.");
      }
    };

  /** Turns a handler result into a tool output; `map` builds the model-facing data and the card. */
  async function call<O>(
    // Handlers are heterogeneous; each one validates its own input, so the endpoint is typed loosely here.
    ep: unknown,
    input: unknown,
    params: Record<string, string>,
    map: (body: O) => { data: unknown; card?: ChatCard },
  ): Promise<ToolOutput> {
    const r = await runEndpoint(rc, ep as EndpointDef<z.ZodType | undefined, O>, input, params);
    if (isError(r)) {
      const e = r.body.error;
      return err(
        r.status,
        e.code,
        e.message,
        e.details === undefined
          ? undefined
          : JSON.parse(JSON.stringify(e.details).slice(0, 2000) || "null"),
      );
    }
    const m = map(r.body as O);
    return ok(m.data, m.card, r.status);
  }

  /** `call` for a paginated list: every page, as one body. */
  async function callAll<O>(
    ep: unknown,
    input: Record<string, unknown> | undefined,
    map: (body: O) => { data: unknown; card?: ChatCard },
  ): Promise<ToolOutput> {
    const r = await runEndpointAll(rc, ep as EndpointDef<z.ZodType | undefined, O>, input);
    if (isError(r)) return err(r.status, r.body.error.code, r.body.error.message);
    const m = map(r.body as O);
    return ok(m.data, m.card, r.status);
  }

  const hc = () => ({ ...hctx(rc), source: "chatbot" as const });

  /** One handler call whose failure the caller turns into a tool error. */
  async function step<O>(ep: unknown, input: unknown, params: Record<string, string> = {}) {
    const r = await runEndpoint(rc, ep as EndpointDef<z.ZodType | undefined, O>, input, params);
    return isError(r)
      ? ({ failed: err(r.status, r.body.error.code, r.body.error.message) } as const)
      : ({ body: r.body as O } as const);
  }
  const clean = (t: string) => safeText(t, 60);

  /**
   * Before a confirmation card: the refusal the acting profile would get from each handler the confirmed
   * action runs, so a card is never shown for something Confirm would refuse. Null when all are allowed.
   */
  async function refusedFor(endpoints: string[], id: string): Promise<ToolOutput | null> {
    for (const name of endpoints) {
      const no = await refusalFor(rc, name, id);
      if (no) return err(no.status, no.code, no.message);
    }
    return null;
  }

  /** Stores a pending action for the user to confirm. Nothing is executed here. */
  async function pendingOutput(p: {
    kind: PendingAction["kind"];
    summary: string;
    facts: string[];
    args: Record<string, unknown>;
    docHash?: string;
  }): Promise<ToolOutput> {
    const now = Date.now();
    const asker = await loadAccess({ ...hctx(rc), source: "chatbot" });
    const action: PendingAction = {
      id: newId("act"),
      kind: p.kind,
      status: "pending",
      ...(rc.did ? { did: rc.did } : {}),
      userId: asker.state.user,
      summary: p.summary,
      facts: p.facts,
      args: p.args,
      docHash: p.docHash,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + CHAT.pendingTtlMs).toISOString(),
    };
    await putPending(rc.store, rc.sid, action);
    const card: PendingCard = {
      actionId: action.id,
      kind: action.kind,
      summary: action.summary,
      facts: action.facts,
      expiresAt: action.expiresAt,
    };
    return {
      ok: true,
      status: 202,
      pending: card,
      data: {
        awaitingUserConfirmation: true,
        actionId: action.id,
        note: "The user must click Confirm in the chat. Do not claim it is done.",
      },
    };
  }

  return { rc, ok, err, guarded, call, callAll, hc, step, clean, refusedFor, pendingOutput };
}

export type Kit = ReturnType<typeof makeKit>;
