import "server-only";
import { checkBotId } from "botid/server";
import { z } from "zod";
import { clientIp, readBodyLimited } from "@/lib/api/endpoint";
import { ApiError } from "@/lib/api/errors";
import { assertJsonContentType, assertSameOrigin } from "@/lib/api/request-guard";
import { consume } from "@/lib/rate-limit";
import { BODY_LIMITS, type PolicyName } from "@/lib/rate-limit/policies";
import { resolveSession } from "@/lib/session/server";
import { sessionSecret } from "@/lib/env";
import { getStore, NotConfiguredError, type Store } from "@/lib/store";
import { botIdEnforced, CHAT, chatEnabled, groqKeyConfigured, mockModelEnabled } from "./config";
import { reserve, type Reservation } from "./budget";
import { pageContextSchema, type PageContext } from "./context";

export const chatBodySchema = z.strictObject({
  message: z
    .string()
    .trim()
    .min(1, "Type a message")
    .max(CHAT.maxMessageChars, `At most ${CHAT.maxMessageChars} characters`),
  /** Where the visitor is. Optional and strictly validated: see `pageContextSchema`. */
  context: pageContextSchema.optional(),
});

export interface Admitted {
  requestId: string;
  ip: string;
  sid: string;
  did: string;
  store: Store;
  message: string;
  context: PageContext | undefined;
  reservation: Extract<Reservation, { ok: true }>;
}

/** Why a chat request was refused. Mapped to an HTTP response by the route; never contains secrets or prompts. */
export class Refusal extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
    public readonly headers?: Record<string, string>,
  ) {
    super(message);
  }
}

const retryAfter = (resetAt: number) =>
  String(Math.max(1, Math.ceil((resetAt - Date.now()) / 1000)));

async function limit(policy: PolicyName, key: string) {
  const r = await consume(policy, key);
  if (!r.ok)
    throw new Refusal(
      429,
      "rate_limited",
      "Too many requests.",
      { policy },
      { "retry-after": retryAfter(r.resetAt) },
    );
}

/**
 * All the gates in order, failing closed: kill switch, configuration, bot check, per-IP limit,
 * session, input validation, chat limits (per IP and per session), then the daily token budget.
 */
export async function admit(req: Request, requestId: string): Promise<Admitted> {
  if (!chatEnabled())
    throw new Refusal(503, "chat_disabled", "The assistant is switched off right now.");
  if (!mockModelEnabled() && !groqKeyConfigured())
    throw new Refusal(503, "not_configured", "The assistant is not configured on this deployment.");

  if (botIdEnforced()) {
    let isBot: boolean;
    try {
      isBot = (await checkBotId()).isBot;
    } catch {
      throw new Refusal(503, "bot_check_failed", "Could not verify this request. Try again.");
    }
    if (isBot) throw new Refusal(403, "bot_detected", "Automated traffic is not allowed here.");
  }

  const ip = clientIp(req);
  await limit("apiIp", ip);
  try {
    assertSameOrigin(req);
    assertJsonContentType(req);
  } catch (e) {
    if (e instanceof ApiError)
      throw new Refusal(
        e.status,
        e.code,
        e.message,
        e.details as Record<string, unknown> | undefined,
        e.headers,
      );
    throw e;
  }

  const session = await resolveSession(req);
  if (!session) {
    if (!sessionSecret())
      throw new Refusal(503, "not_configured", "Service temporarily unavailable");
    throw new Refusal(401, "no_session", "No valid session");
  }

  // Validate before spending any chat quota on junk.
  let message: string;
  let context: PageContext | undefined;
  try {
    const text = await readBodyLimited(req, BODY_LIMITS.chat);
    if (text === null) throw new Refusal(422, "validation_failed", "Type a message");
    const parsed = chatBodySchema.safeParse(JSON.parse(text));
    if (!parsed.success)
      throw new Refusal(
        422,
        "validation_failed",
        parsed.error.issues[0]?.message ?? "Invalid message",
        // Every issue, in the same shape the v1 API uses, not only the first one.
        z.flattenError(parsed.error) as Record<string, unknown>,
      );
    message = parsed.data.message;
    context = parsed.data.context;
  } catch (e) {
    if (e instanceof Refusal) throw e;
    if (e instanceof ApiError)
      throw new Refusal(
        e.status,
        e.code,
        e.message,
        e.details as Record<string, unknown> | undefined,
        e.headers,
      );
    throw new Refusal(400, "invalid_json", "Body must be valid JSON");
  }

  await limit("chatIpHour", ip);
  await limit("chatIpDay", ip);
  await limit("chatSessionDay", session.sid);

  let store: Store;
  try {
    store = getStore();
  } catch (e) {
    if (e instanceof NotConfiguredError)
      throw new Refusal(503, "not_configured", "Service temporarily unavailable");
    throw e;
  }

  const reservation = await reserve(store, ip);
  if (!reservation.ok) {
    throw new Refusal(
      429,
      "budget_exhausted",
      reservation.reason === "ip"
        ? "You have used your share of today's assistant budget. Try again tomorrow."
        : "The assistant has reached its daily budget. It resets at midnight UTC.",
      { reason: reservation.reason },
    );
  }
  return {
    requestId,
    ip,
    sid: session.sid,
    did: session.did,
    store,
    message,
    context,
    reservation,
  };
}
