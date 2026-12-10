import "server-only";
import { canonicalJson, sha256Hex } from "@/lib/hash";
import type { HandlerCtx, HandlerResult } from "./endpoint";
import { ApiError } from "./errors";
import { HEADER_IDEMPOTENCY_KEY } from "./types";

/**
 * `Idempotency-Key` for writes. A client that sends the same key again (a retry after a lost response)
 * gets the first response back instead of acting twice. Keys belong to one browser in one workspace and
 * one endpoint, and are kept for 24 hours.
 *
 * - A key is claimed with `SET NX` before the handler runs, so two requests with one key never both run;
 *   the second is told to retry (409 `idempotency_in_progress`).
 * - Only a successful response is kept. A refused request (4xx) or a failure (5xx) releases the key, so
 *   the client can fix the cause and send the same key again.
 * - The same key with a different body or path is refused (422 `idempotency_key_reused`).
 */

/** UUIDs and similar tokens. Kept tight because the key becomes part of a store key. */
const KEY_RE = /^[A-Za-z0-9_.:-]{8,128}$/;
/** How long a claim may stay unanswered before another request may take the key. */
const PENDING_TTL_SECONDS = 60;
export const IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60;
/** Responses larger than this are not kept: a retry is still refused, but without the first response. */
export const MAX_KEPT_BYTES = 64 * 1024;
/** Responses kept per workspace per day; past it, keys still guard against repeats but keep no body. */
export const MAX_KEPT_PER_SESSION = 100;

type Saved =
  | { state: "pending"; fp: string; token: string }
  | {
      state: "done";
      fp: string;
      status: number;
      /** Absent when the response was too large to keep, or the daily allowance was used. */
      body?: unknown;
      /** The workspace the browser moved to (join, leave), so a replay can set the cookie again. */
      moveTo?: string;
    };

export interface Claim {
  key: string;
  fp: string;
  token: string;
}

/** The request's key, or null without one. A malformed key is refused rather than ignored. */
export function readIdempotencyKey(headers: Headers): string | null {
  const raw = headers.get(HEADER_IDEMPOTENCY_KEY);
  if (raw === null) return null;
  const key = raw.trim();
  if (!KEY_RE.test(key))
    throw new ApiError(
      400,
      "invalid_idempotency_key",
      "Idempotency-Key must be 8 to 128 letters, digits, dots, colons, hyphens or underscores",
    );
  return key;
}

const storeKey = (ctx: HandlerCtx, endpoint: string, key: string) =>
  `s:${ctx.sid}:idem:${ctx.did ?? "-"}:${endpoint}:${key}`;
const keptCountKey = (sid: string) => `s:${sid}:idemkept`;

/**
 * Claim the key before running the handler. Returns the claim to settle afterwards, or the saved
 * response when this key already succeeded with the same request.
 */
export async function claimKey(
  ctx: HandlerCtx,
  endpoint: string,
  key: string,
  request: { params: Record<string, string>; input: unknown },
): Promise<{ claim: Claim } | { replay: HandlerResult; moveTo?: string }> {
  const fp = await sha256Hex(canonicalJson({ endpoint, ...request }));
  const k = storeKey(ctx, endpoint, key);
  const token = crypto.randomUUID();
  const pending: Saved = { state: "pending", fp, token };
  for (let attempt = 0; attempt < 2; attempt++) {
    if (await ctx.store.setNx(k, JSON.stringify(pending), PENDING_TTL_SECONDS))
      return { claim: { key: k, fp, token } };
    const raw = await ctx.store.get(k);
    if (raw === null) continue; // Released or expired in between: try to claim it again.
    const saved = JSON.parse(raw) as Saved;
    if (saved.fp !== fp)
      throw new ApiError(
        422,
        "idempotency_key_reused",
        "This Idempotency-Key was already used for a different request. Use a new key.",
      );
    if (saved.state === "pending")
      throw new ApiError(
        409,
        "idempotency_in_progress",
        "A request with this Idempotency-Key is still running. Try again shortly.",
        undefined,
        { "retry-after": "1" },
      );
    if (!("body" in saved))
      throw new ApiError(
        409,
        "idempotency_replay_unavailable",
        "A request with this Idempotency-Key already succeeded. Its response was not kept: read the record to see the result.",
      );
    return {
      replay: { status: saved.status, body: saved.body },
      ...(saved.moveTo ? { moveTo: saved.moveTo } : {}),
    };
  }
  throw new ApiError(
    409,
    "idempotency_in_progress",
    "A request with this Idempotency-Key is still running. Try again shortly.",
    undefined,
    { "retry-after": "1" },
  );
}

/**
 * Settle a claim with the handler's outcome: keep a success for replay, release the key otherwise.
 * The claim stays in the workspace it was made in, even when the handler moved the browser elsewhere.
 */
export async function settleKey(
  ctx: HandlerCtx,
  claim: Claim,
  result: HandlerResult | null,
): Promise<void> {
  const pending = JSON.stringify({ state: "pending", fp: claim.fp, token: claim.token });
  if (!result || result.status >= 400) {
    await ctx.store.delIfEquals(claim.key, pending);
    return;
  }
  const body = JSON.stringify(result.body ?? null);
  const kept =
    new TextEncoder().encode(body).byteLength <= MAX_KEPT_BYTES &&
    (await ctx.store.incrBy(keptCountKey(ctx.sid), 1, IDEMPOTENCY_TTL_SECONDS)) <=
      MAX_KEPT_PER_SESSION;
  const done: Saved = {
    state: "done",
    fp: claim.fp,
    status: result.status,
    ...(kept ? { body: result.body ?? null } : {}),
    ...(result.moveTo ? { moveTo: result.moveTo } : {}),
  };
  await ctx.store.set(claim.key, JSON.stringify(done), IDEMPOTENCY_TTL_SECONDS);
}
