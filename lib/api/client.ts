"use client";

import { clipBody } from "./log-format";
import { useApiLog } from "./log-store";
import { useToasts } from "@/lib/q2c/toasts";
import { HEADER_REQUEST_ID, HEADER_SOURCE, type ApiErrorBody, type ApiSource } from "./types";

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
}

/**
 * The single fetch wrapper for every UI call to /api/*. It stamps a client request id (echoed
 * back by the server for correlation), measures latency, and records the exchange in the
 * API log store. Throws ApiClientError for non-2xx responses.
 */
export async function apiFetch<T>(path: string, opts: ApiFetchOptions = {}): Promise<T> {
  const method = opts.method ?? "GET";
  const source = opts.source ?? "ui";
  const requestId = crypto.randomUUID();
  const at = Date.now();
  const t0 = performance.now();

  let status = 0;
  let responseBody: unknown = null;
  let serverRequestId: string | null = null;
  let serverMs: number | undefined;
  try {
    const res = await fetch(path, {
      method,
      credentials: "same-origin",
      signal: opts.signal,
      headers: {
        accept: "application/json",
        [HEADER_REQUEST_ID]: requestId,
        [HEADER_SOURCE]: source,
        ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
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
    if (!res.ok) {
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
