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

interface AdmittedBase {
  requestId: string;
  ip: string;
  sid: string;
  did: string;
  store: Store;
  reservation: Extract<Reservation, { ok: true }>;
}

export interface Admitted extends AdmittedBase {
  message: string;
  context: PageContext | undefined;
}

/** What differs between the chat route and paste mode; every other gate is shared. */
export interface AdmitOptions<T> {
  bodyLimit: number;
  schema: z.ZodType<T>;
  /** Rate limits counted once the body is valid, in order. */
  policies: Array<{ policy: PolicyName; key: "ip" | "sid" }>;
  /** Tokens reserved against the daily budgets before the model runs. */
  reserveTokens: number;
}

const CHAT_ADMIT: AdmitOptions<z.infer<typeof chatBodySchema>> = {
  bodyLimit: BODY_LIMITS.chat,
  schema: chatBodySchema,
  policies: [
    { policy: "chatIpHour", key: "ip" },
    { policy: "chatIpDay", key: "ip" },
    { policy: "chatSessionDay", key: "sid" },
  ],
  reserveTokens: CHAT.turnReserve,
};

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
  const { body, ...rest } = await admitWith(req, requestId, CHAT_ADMIT);
  return { ...rest, message: body.message, context: body.context };
}

/** The shared gates with a route's own body schema, limits and token reservation. */
export async function admitWith<T>(
  req: Request,
  requestId: string,
  opts: AdmitOptions<T>,
): Promise<AdmittedBase & { body: T }> {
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
  let body: T;
  try {
    const text = await readBodyLimited(req, opts.bodyLimit);
    if (text === null) throw new Refusal(422, "validation_failed", "Type a message");
    const parsed = opts.schema.safeParse(JSON.parse(text));
    if (!parsed.success)
      throw new Refusal(
        422,
        "validation_failed",
        parsed.error.issues[0]?.message ?? "Invalid message",
        // Every issue, in the same shape the v1 API uses, not only the first one.
        z.flattenError(parsed.error) as Record<string, unknown>,
      );
    body = parsed.data;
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

  for (const p of opts.policies) await limit(p.policy, p.key === "ip" ? ip : session.sid);

  let store: Store;
  try {
    store = getStore();
  } catch (e) {
    if (e instanceof NotConfiguredError)
      throw new Refusal(503, "not_configured", "Service temporarily unavailable");
    throw e;
  }

  const reservation = await reserve(store, ip, opts.reserveTokens);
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
    body,
    reservation,
  };
}
