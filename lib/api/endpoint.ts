import "server-only";
import { z } from "zod";
import { consume, type LimitResult } from "@/lib/rate-limit";
import { BODY_LIMITS, type PolicyName } from "@/lib/rate-limit/policies";
import { getStore, NotConfiguredError, type Store } from "@/lib/store";
import { resolveSession, sessionCookieHeader } from "@/lib/session/server";
import { sessionSecret } from "@/lib/env";
import { authorize } from "@/lib/access/enforce";
import { ensureBootstrapped } from "@/lib/seed/bootstrap";
import { markWrite } from "@/lib/workspace";
import { ApiError } from "./errors";
import { claimKey, readIdempotencyKey, settleKey } from "./idempotency";
import { assertJsonContentType, assertSameOrigin } from "./request-guard";
import { requestIdFrom } from "./request-id";
import {
  HEADER_IDEMPOTENT_REPLAYED,
  HEADER_REQUEST_ID,
  type ApiErrorBody,
  type ApiLogEvent,
  type ApiSource,
} from "./types";

export interface HandlerCtx {
  requestId: string;
  sid: string;
  /** The browser making the call (empty for internal calls). Run as is kept per device. */
  did?: string;
  ip: string;
  source: ApiSource;
  /** Set when automation (a flow) acts on the visitor's behalf, so field history says so. */
  actor?: "Flow";
  /** Who the session is running as (set by the access check). New records they create are theirs. */
  userId?: string;
  /** Set while example data is seeded, so records are spread across owners instead of all going to one. */
  seed?: boolean;
  /** While seeding: how many records of each kind have been given an owner, to deal owners in turn. */
  seedTurns?: Record<string, number>;
  store: Store;
  params: Record<string, string>;
  /**
   * The stored value of each record this request has read, by `kind:id`. An update is written only
   * if the record still holds what was read, so a write based on a stale read is refused (409).
   */
  reads?: Map<string, string>;
  /** Set when the request carried `rev`: the first write to that record must find that rev stored. */
  expect?: { kind: string; id: string; rev: number; checked: boolean };
}

export interface HandlerResult<T = unknown> {
  status: number;
  body: T;
  /** The workspace this browser moves to (join, leave): the route sets its session cookie. */
  moveTo?: string;
}

export const json = <T>(body: T, status = 200): HandlerResult<T> => ({ status, body });

export interface EndpointDef<S extends z.ZodType | undefined, O> {
  name: string;
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  /** Documentation path, e.g. /api/v1/accounts/:id. Used in the API panel. */
  path: string;
  /** Input schema (strict). For GET it validates the query string. */
  input?: S;
  maxBodyBytes?: number;
  /**
   * The success body, as a strict schema: the response schema in `public/openapi.json`. Typed so that
   * what it parses to must be what `run` returns (a field `run` returns that the schema lacks is a
   * compile error); a schema field `run` never returns fails the response check in tests.
   */
  output: z.ZodType<NoInfer<O>>;
  run: (
    ctx: HandlerCtx,
    input: S extends z.ZodType ? z.output<S> : undefined,
  ) => Promise<HandlerResult<O>>;
}

export function defineEndpoint<S extends z.ZodType | undefined, O>(
  def: EndpointDef<S, O>,
): EndpointDef<S, O> {
  return def;
}

/**
 * Tests and the e2e server set `API_CHECK_RESPONSES=1`, so every success body any test produces is
 * checked against the endpoint's documented schema. Off in production: a check there would cost time
 * on every response and could only turn a working answer into an error. Only paths and issue codes go
 * into the error, never values.
 */
export function checkOutput(def: { name: string; output: z.ZodType }, result: HandlerResult) {
  if (result.status >= 400 || process.env.API_CHECK_RESPONSES !== "1") return;
  const parsed = def.output.safeParse(result.body);
  if (parsed.success) return;
  const where = parsed.error.issues
    .slice(0, 5)
    .map((i) => `${i.path.join(".") || "(root)"}: ${i.code}`)
    .join("; ");
  throw new Error(`Response of ${def.name} does not match its schema: ${where}`);
}

/* ----------------------------- request helpers ---------------------------- */

/**
 * The visitor's IP, for rate limits. On Vercel only the platform's own header counts. Elsewhere (local
 * runs, tests, a host behind its own proxy) the usual forwarding headers are read, which is only safe
 * behind a proxy that overwrites them.
 */
export function clientIp(req: Request): string {
  const h = req.headers;
  const vercel = h.get("x-vercel-forwarded-for");
  if (vercel) return vercel.split(",")[0]!.trim();
  if (process.env.VERCEL) return "unknown";
  const real = h.get("x-real-ip");
  if (real) return real.trim();
  const xff = h.get("x-forwarded-for");
  if (xff) return xff.split(",")[0]!.trim();
  return "unknown";
}

export async function readBodyLimited(req: Request, max: number): Promise<string | null> {
  const declared = req.headers.get("content-length");
  if (declared && Number(declared) > max)
    throw new ApiError(413, "payload_too_large", "Request body too large");
  if (!req.body) return null;
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    let chunk: ReadableStreamReadResult<Uint8Array>;
    try {
      chunk = await reader.read();
    } catch {
      // Client aborted or the stream failed mid-body: a client error, not a server fault.
      throw new ApiError(400, "bad_request", "Request body could not be read");
    }
    const { done, value } = chunk;
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      throw new ApiError(413, "payload_too_large", "Request body too large");
    }
    chunks.push(value);
  }
  if (total === 0) return null;
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    buf.set(c, off);
    off += c.byteLength;
  }
  return new TextDecoder().decode(buf);
}

/** The budget with the fewest requests left, so the headers tell a client when it will be refused. */
function tighter(a: LimitResult | null, b: LimitResult): LimitResult {
  return !a || b.remaining < a.remaining ? b : a;
}

function rateHeaders(r: LimitResult | null): Record<string, string> {
  if (!r) return {};
  return {
    "ratelimit-limit": String(r.limit),
    "ratelimit-remaining": String(Math.max(0, r.remaining)),
    "ratelimit-reset": String(Math.max(0, Math.ceil((r.resetAt - Date.now()) / 1000))),
  };
}

export function tooMany(policy: PolicyName, r: LimitResult): ApiError {
  const retry = Math.max(1, Math.ceil((r.resetAt - Date.now()) / 1000));
  return new ApiError(
    429,
    "rate_limited",
    "Too many requests. Please slow down.",
    { policy },
    {
      ...rateHeaders(r),
      "retry-after": String(retry),
    },
  );
}

/* ------------------------------ route adapter ----------------------------- */

/** The session cookie that moves this browser to another workspace. */
async function moveCookies(sid: string): Promise<string[]> {
  const cookie = await sessionCookieHeader(sid);
  if (!cookie) throw new NotConfiguredError("SESSION_SECRET");
  return [cookie];
}

export type RouteCtx = { params?: Promise<Record<string, string | string[]>> };

/** Wrap an endpoint as a Next.js route handler with all abuse controls applied. */
export function toRoute<S extends z.ZodType | undefined, O>(def: EndpointDef<S, O>) {
  const isWrite = def.method !== "GET";

  return async function route(req: Request, routeCtx?: RouteCtx): Promise<Response> {
    const started = Date.now();
    const requestId = requestIdFrom(req.headers);
    const url = new URL(req.url);
    // Over HTTP the caller is always the UI (or a script): only `invoke` below, which the assistant
    // calls in process, attributes a change to the assistant. A browser header cannot claim it.
    const source: ApiSource = "ui";
    let rl: LimitResult | null = null;

    const respond = (
      status: number,
      body: unknown,
      extra: Record<string, string> = {},
      cookies: string[] = [],
    ) => {
      const headers = new Headers({
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        [HEADER_REQUEST_ID]: requestId,
        "server-timing": `app;dur=${Date.now() - started}`,
        ...rateHeaders(rl),
        ...extra,
      });
      for (const c of cookies) headers.append("set-cookie", c);
      return new Response(JSON.stringify(body), { status, headers });
    };

    try {
      const ip = clientIp(req);

      const ipLimit = await consume("apiIp", ip);
      rl = ipLimit;
      if (!ipLimit.ok) throw tooMany("apiIp", ipLimit);
      assertSameOrigin(req);

      const session = await resolveSession(req);
      if (!session) {
        // Without a secret no session can exist: that is the server's fault, not the caller's.
        if (!sessionSecret()) throw new NotConfiguredError("SESSION_SECRET");
        throw new ApiError(401, "no_session", "No valid session");
      }

      if (session.isNew) {
        const created = await consume("sessionCreateIp", ip);
        if (!created.ok) throw tooMany("sessionCreateIp", created);
      }
      // The shared-workspace poll has its own per-device budget, so it cannot eat the session's.
      const polling = def.name === "workspace.status";
      const sLimit = polling
        ? await consume("workspacePoll", `${session.sid}:${session.did}`)
        : await consume("apiSession", session.sid);
      if (!sLimit.ok) throw tooMany(polling ? "workspacePoll" : "apiSession", sLimit);
      rl = tighter(rl, sLimit);
      if (isWrite) {
        const wLimit = await consume("apiWriteSession", session.sid);
        if (!wLimit.ok) throw tooMany("apiWriteSession", wLimit);
        rl = tighter(rl, wLimit);
      }

      let raw: unknown = undefined;
      if (def.method === "GET") {
        raw = Object.fromEntries(url.searchParams);
      } else {
        const text = await readBodyLimited(req, def.maxBodyBytes ?? BODY_LIMITS.default);
        if (text !== null) {
          assertJsonContentType(req);
          try {
            raw = JSON.parse(text);
          } catch {
            throw new ApiError(400, "invalid_json", "Body must be valid JSON");
          }
        }
      }

      let input: unknown = undefined;
      if (def.input) {
        const parsed = def.input.safeParse(raw ?? {});
        if (!parsed.success) {
          throw new ApiError(
            422,
            "validation_failed",
            "Input validation failed",
            z.flattenError(parsed.error as z.ZodError),
          );
        }
        input = parsed.data;
      } else if (def.method !== "GET" && raw !== undefined) {
        throw new ApiError(422, "validation_failed", "This endpoint takes no body");
      } else if (def.method === "GET" && url.searchParams.size > 0) {
        // Same rule as a schema's unknown keys: a typo in a filter must not silently return everything.
        throw new ApiError(422, "validation_failed", "This endpoint takes no query parameters", {
          formErrors: [],
          fieldErrors: Object.fromEntries(
            [...url.searchParams.keys()].map((k) => [k, ["Unrecognized parameter"]]),
          ),
        });
      }

      const params: Record<string, string> = {};
      for (const [k, v] of Object.entries((await routeCtx?.params) ?? {})) {
        params[k] = Array.isArray(v) ? v.join("/") : v;
      }

      const ctx: HandlerCtx = {
        requestId,
        sid: session.sid,
        did: session.did,
        ip,
        source,
        store: getStore(),
        params,
        reads: new Map(),
      };
      if (def.name !== "session.reset") await ensureBootstrapped(ctx);
      await authorize(ctx, def.name);

      // A retry that carries the key of a request that already succeeded gets that response back.
      const idemKey = isWrite ? readIdempotencyKey(req.headers) : null;
      const claimed = idemKey ? await claimKey(ctx, def.name, idemKey, { params, input }) : null;
      if (claimed && "replay" in claimed) {
        const cookies = claimed.moveTo ? await moveCookies(claimed.moveTo) : [];
        return respond(
          claimed.replay.status,
          claimed.replay.body,
          { [HEADER_IDEMPOTENT_REPLAYED]: "true" },
          cookies,
        );
      }
      const claim = claimed?.claim;

      let result: HandlerResult<O>;
      try {
        result = await def.run(ctx, input as never);
        checkOutput(def, result);
      } catch (err) {
        if (claim) await settleKey(ctx, claim, null).catch(() => {});
        throw err;
      }
      if (claim) await settleKey(ctx, claim, result);
      if (isWrite && result.status < 400 && !def.name.startsWith("workspace."))
        await markWrite(ctx).catch(() => {});
      const cookies = result.moveTo ? await moveCookies(result.moveTo) : [];
      return respond(result.status, result.body, {}, cookies);
    } catch (err) {
      if (err instanceof ApiError) {
        const body: ApiErrorBody = {
          error: { code: err.code, message: err.message, requestId, details: err.details },
        };
        return respond(err.status, body, err.headers);
      }
      if (err instanceof NotConfiguredError) {
        const body: ApiErrorBody = {
          error: { code: "not_configured", message: "Service temporarily unavailable", requestId },
        };
        return respond(503, body);
      }
      // Never log request bodies or secrets: only the error class, message and request id.
      console.error(`[api] ${def.name} failed`, {
        requestId,
        error: err instanceof Error ? `${err.name}: ${err.message}` : "unknown",
      });
      const body: ApiErrorBody = {
        error: { code: "internal_error", message: "Internal error", requestId },
      };
      return respond(500, body);
    }
  };
}

/* --------------------- in-process invocation (chatbot) -------------------- */

/**
 * Call an endpoint's handler directly (no HTTP) while producing the same log event the
 * UI panel shows. Validation and ctx are the caller's responsibility (the chat route has
 * already enforced session, rate limits, and budget).
 */
export async function invoke<S extends z.ZodType | undefined, O>(
  def: EndpointDef<S, O>,
  ctx: Omit<HandlerCtx, "source">,
  rawInput: unknown,
  resolvedPath: string = def.path,
  /** Who the change is attributed to: the assistant, or a person acting through a page (a hand-off review). */
  source: ApiSource = "chatbot",
): Promise<{ result: HandlerResult<O | ApiErrorBody>; event: ApiLogEvent }> {
  const at = Date.now();
  let result: HandlerResult<O | ApiErrorBody>;
  try {
    let input: unknown = undefined;
    if (def.input) {
      const parsed = def.input.safeParse(rawInput ?? {});
      if (!parsed.success) {
        throw new ApiError(
          422,
          "validation_failed",
          "Input validation failed",
          z.flattenError(parsed.error as z.ZodError),
        );
      }
      input = parsed.data;
    }
    const full = { ...ctx, source };
    await authorize(full, def.name);
    result = await def.run(full, input as never);
    checkOutput(def, result);
    if (def.method !== "GET" && result.status < 400) await markWrite(full).catch(() => {});
  } catch (err) {
    if (!(err instanceof ApiError))
      // Same rule as the HTTP path: the error class, message and request id, never the input.
      console.error(`[api] ${def.name} failed (in-process)`, {
        requestId: ctx.requestId,
        error: err instanceof Error ? `${err.name}: ${err.message}` : "unknown",
      });
    const e = err instanceof ApiError ? err : new ApiError(500, "internal_error", "Internal error");
    result = {
      status: e.status,
      body: {
        error: { code: e.code, message: e.message, requestId: ctx.requestId, details: e.details },
      },
    };
  }
  return {
    result,
    event: {
      id: ctx.requestId,
      at,
      method: def.method,
      path: resolvedPath,
      status: result.status,
      latencyMs: Date.now() - at,
      source,
      request: rawInput ?? null,
      response: result.body,
    },
  };
}
