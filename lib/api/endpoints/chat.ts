import "server-only";
import { withLock } from "@/lib/data/lock";
import { loadAccess } from "@/lib/access/enforce";
import { userName } from "@/lib/access/model";
import { z } from "zod";
import { ApiError, notFound } from "@/lib/api/errors";
import { defineEndpoint, json } from "@/lib/api/endpoint";
import { ok } from "@/lib/api/responses/kit";
import {
  chatAction,
  chatDecision,
  chatMessages,
  chatStatus as chatStatusSchema,
  runTrace,
} from "@/lib/api/responses/assistant";
import { budgetState } from "@/lib/chat/budget";
import { blockerFor, executePending } from "@/lib/chat/actions";
import { CHAT, chatEnabled, groqKeyConfigured, mockModelEnabled } from "@/lib/chat/config";
import {
  clearHistory,
  getPending,
  loadHistory,
  updatePending,
  type PendingAction,
} from "@/lib/chat/history";
import { getTrace } from "@/lib/chat/trace-store";
import type { ActionView, ChatStatus } from "@/lib/chat/types";
import { POLICIES } from "@/lib/rate-limit/policies";
import type { ApiLogEvent } from "@/lib/api/types";

const msgKey = (sid: string) => `chat:msgs:${sid}`;

/** Counted when the chat route accepts a message; read here without consuming. */
export const countMessage = (store: import("@/lib/store").Store, sid: string) =>
  store.incrBy(msgKey(sid), 1, 86_400);

/** Messages a session can still send today, given how many it has sent (the server-side count). */
export const messagesLeft = (sent: number) => Math.max(0, POLICIES.chatSessionDay.limit - sent);

const view = (a: PendingAction): ActionView => ({
  id: a.id,
  kind: a.kind,
  status: a.status,
  summary: a.summary,
  facts: a.facts,
  expiresAt: a.expiresAt,
  card: a.card,
  error: a.error,
});

export const chatStatus = defineEndpoint({
  name: "chat.status",
  method: "GET",
  path: "/api/v1/chat/status",
  output: chatStatusSchema,
  async run(ctx) {
    const used = Number((await ctx.store.get(msgKey(ctx.sid))) ?? 0);
    const b = await budgetState(ctx.store);
    const status: ChatStatus = {
      enabled: chatEnabled(),
      configured: groqKeyConfigured() || mockModelEnabled(),
      budget: b.state,
      messagesLeft: messagesLeft(used),
      limits: {
        maxMessageChars: CHAT.maxMessageChars,
        messagesPerSession: POLICIES.chatSessionDay.limit,
      },
    };
    return json(status);
  },
});

export const chatHistory = defineEndpoint({
  name: "chat.history",
  method: "GET",
  path: "/api/v1/chat/history",
  output: chatMessages,
  async run(ctx) {
    return json({ messages: await loadHistory(ctx.store, ctx.sid) });
  },
});

export const chatClear = defineEndpoint({
  name: "chat.clear",
  method: "DELETE",
  path: "/api/v1/chat/history",
  output: ok,
  async run(ctx) {
    await clearHistory(ctx.store, ctx.sid);
    return json({ ok: true });
  },
});

/** One of this session's run traces, for the run viewer. Another session's run is simply not found. */
export const getChatRun = defineEndpoint({
  name: "chat.getRun",
  method: "GET",
  path: "/api/v1/chat/runs/:id",
  output: runTrace,
  async run(ctx) {
    const t = await getTrace(ctx.store, ctx.sid, ctx.params.id!);
    if (!t) throw notFound("Run");
    return json(t);
  },
});

export const getChatAction = defineEndpoint({
  name: "chat.getAction",
  method: "GET",
  path: "/api/v1/chat/actions/:id",
  output: chatAction,
  async run(ctx) {
    const a = await getPending(ctx.store, ctx.sid, ctx.params.id!);
    if (!a) throw notFound("Action");
    return json(view(a));
  },
});

/**
 * The user's decision on a pending sign or amend action. This is the ONLY way such an action runs:
 * the model cannot call it. A confirmed action is executed through the same handlers the UI uses;
 * the resulting API calls are returned so the API panel can show them as chatbot calls.
 */
export const decideChatAction = defineEndpoint({
  name: "chat.decideAction",
  method: "POST",
  path: "/api/v1/chat/actions/:id",
  output: chatDecision,
  input: z.strictObject({ decision: z.enum(["confirm", "cancel"]) }),
  run: (ctx, input) =>
    withLock(ctx, `action:${ctx.params.id}`, async () => {
      const a = await getPending(ctx.store, ctx.sid, ctx.params.id!);
      if (!a) throw notFound("Action");
      if (a.status !== "pending") {
        throw new ApiError(
          409,
          `already_${a.status}`,
          a.status === "expired"
            ? "This confirmation has expired. Ask the assistant again."
            : `This action was already ${a.status}.`,
          view(a),
        );
      }
      if (input.decision === "cancel") {
        const next: PendingAction = { ...a, status: "cancelled" };
        await updatePending(ctx.store, ctx.sid, next);
        return json({ action: view(next), events: [] as ApiLogEvent[] });
      }
      // Only whoever asked can confirm: the same device, running as the same person. The action stays
      // pending, so they can still confirm it, and anyone can cancel it.
      if (a.did && a.did !== ctx.did)
        throw new ApiError(
          409,
          "wrong_device",
          "This was asked for on another device. Confirm it there, or ask the assistant again here.",
          view(a),
        );
      if (a.userId) {
        const now = (await loadAccess(ctx)).state.user;
        if (now !== a.userId)
          throw new ApiError(
            409,
            "wrong_signer",
            `This was asked for while running as ${userName(a.userId)}. Switch Run as back to confirm it, or ask the assistant again.`,
            view(a),
          );
      }
      const events: ApiLogEvent[] = [];
      const rc = {
        sid: ctx.sid,
        did: ctx.did,
        ip: ctx.ip,
        store: ctx.store,
        emit: (e: ApiLogEvent) => events.push(e),
      };
      // A known refusal leaves the action pending, so the visitor can fix the cause and confirm again.
      const blocker = await blockerFor(rc, a);
      if (blocker) throw new ApiError(409, blocker.code, blocker.message, view(a));
      // The lock above makes the check and this mark one step; marking first also keeps a later
      // request from running it again after this one finishes.
      await updatePending(ctx.store, ctx.sid, { ...a, status: "confirmed" });
      const result = await executePending(rc, a);
      const next: PendingAction = result.ok
        ? { ...a, status: "confirmed", card: result.card }
        : { ...a, status: "failed", error: result.error };
      await updatePending(ctx.store, ctx.sid, next);
      return json({ action: view(next), events });
    }),
});
