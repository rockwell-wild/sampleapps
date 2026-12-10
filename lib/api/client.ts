"use client";

import { clipBody } from "./log-format";
import { useApiLog } from "./log-store";
import { useToasts } from "@/lib/q2c/toasts";
import {
  HEADER_IDEMPOTENCY_KEY,
  HEADER_REQUEST_ID,
  HEADER_SOURCE,
  type ApiErrorBody,
  type ApiSource,
} from "./types";

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: ApiErrorBody | null,
    public readonly requestId: string | null,
  ) {
    super(body?.error.message ?? `Request failed with status ${status}`);
    this.name = "ApiClientError";
  }
}

export interface ApiFetchOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  source?: ApiSource;
  signal?: AbortSignal;
  /**
   * Writes carry an `Idempotency-Key` so a retry cannot act twice. One is made per call; pass your own
   * to make two calls one action (a form that may be submitted again after an error).
   */
  idempotencyKey?: string;
}

/** Waits before each retry of a write whose response was lost. */
const RETRY_DELAYS_MS = [400, 1200];

const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      reject(signal.reason);
    });
  });

/**
 * The single fetch wrapper for every UI call to /api/*. It stamps a client request id (echoed
 * back by the server for correlation), measures latency, and records the exchange in the
 * API log store. Throws ApiClientError for non-2xx responses.
 *
 * A write that fails on the network, or finds its first attempt still running, is sent again with
 * the same `Idempotency-Key`: the server acts once and returns the first response to the retry.
 */
export async function apiFetch<T>(path: string, opts: ApiFetchOptions = {}): Promise<T> {
  const method = opts.method ?? "GET";
  const source = opts.source ?? "ui";
  const requestId = crypto.randomUUID();
  const at = Date.now();
  const t0 = performance.now();
  const idempotencyKey =
    method === "GET" ? undefined : (opts.idempotencyKey ?? crypto.randomUUID());

  let status = 0;
  let responseBody: unknown = null;
  let serverRequestId: string | null = null;
  let serverMs: number | undefined;
  try {
    for (let attempt = 0; ; attempt++) {
      const retryAfter = idempotencyKey ? RETRY_DELAYS_MS[attempt] : undefined;
      let res: Response;
      try {
        res = await fetch(path, {
          method,
          credentials: "same-origin",
          signal: opts.signal,
          headers: {
            accept: "application/json",
            [HEADER_REQUEST_ID]: requestId,
            [HEADER_SOURCE]: source,
            ...(idempotencyKey ? { [HEADER_IDEMPOTENCY_KEY]: idempotencyKey } : {}),
            ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
          },
          body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        });
      } catch (err) {
        // A network failure (not a cancel): the write may or may not have happened, so send it again.
        if (retryAfter === undefined || opts.signal?.aborted) throw err;
        await pause(retryAfter, opts.signal);
        continue;
      }
      status = res.status;
      serverRequestId = res.headers.get(HEADER_REQUEST_ID);
      const timing = /dur=(\d+(?:\.\d+)?)/.exec(res.headers.get("server-timing") ?? "");
      if (timing) serverMs = Number(timing[1]);
      const text = await res.text();
      try {
        responseBody = text ? JSON.parse(text) : null;
      } catch {
        responseBody = text.slice(0, 2000);
      }
      const inProgress =
        status === 409 &&
        (responseBody as ApiErrorBody | null)?.error?.code === "idempotency_in_progress";
      if (!inProgress || retryAfter === undefined) break;
      await pause(retryAfter, opts.signal);
    }
    if (status < 200 || status > 299) {
      const refused = (responseBody as ApiErrorBody | null)?.error;
      // A profile that may not do something should always be told why, however the caller words its own error.
      if (status === 403 && refused?.code === "forbidden" && method !== "GET")
        useToasts.getState().push({ message: refused.message });
      throw new ApiClientError(status, (responseBody as ApiErrorBody) ?? null, serverRequestId);
    }
    return responseBody as T;
  } finally {
    useApiLog.getState().push({
      id: serverRequestId ?? requestId,
      at,
      method,
      path,
      status,
      latencyMs: Math.round(performance.now() - t0),
      source,
      serverMs,
      request: clipBody(opts.body ?? null),
      response: clipBody(responseBody),
    });
  }
}

/**
 * Every record of a paginated list: follows `nextCursor` until the last page, 100 at a time, and
 * returns one response with all the rows. Fields other than `data` (`today`, say) come from the first
 * page. Lists show everything a session holds (at most 200 records), so screens need no paging of
 * their own; the API pages so a script or a large session never gets one huge response.
 */
export async function apiFetchAll<T, R extends object = object>(
  path: string,
  opts: Pick<ApiFetchOptions, "signal" | "source"> = {},
): Promise<R & { data: T[] }> {
  const sep = path.includes("?") ? "&" : "?";
  let cursor: string | null = null;
  let first: (R & { data: T[] }) | null = null;
  const data: T[] = [];
  do {
    const url: string = `${path}${sep}limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const page: R & { data: T[]; nextCursor?: string | null } = await apiFetch(url, opts);
    first ??= page;
    data.push(...page.data);
    cursor = page.nextCursor ?? null;
  } while (cursor);
  const { nextCursor: _n, ...rest } = first as R & { data: T[]; nextCursor?: unknown };
  void _n;
  return { ...(rest as R), data };
}
