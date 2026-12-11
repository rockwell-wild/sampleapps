import "server-only";
import { invoke, type EndpointDef, type HandlerCtx, type HandlerResult } from "@/lib/api/endpoint";
import type { ApiErrorBody, ApiLogEvent } from "@/lib/api/types";
import type { Store } from "@/lib/store";
import type { z } from "zod";

/** Everything a chat turn needs to call the same handlers the UI uses. */
export interface RunCtx {
  sid: string;
  did?: string;
  ip: string;
  store: Store;
  /** The site's origin as the caller reached it (MCP only), for links a result hands to a person. */
  origin?: string;
  /** Receives one log event per handler call, streamed to the browser for the API panel. */
  emit: (e: ApiLogEvent) => void;
}

export const hctx = (
  rc: RunCtx,
  params: Record<string, string> = {},
): Omit<HandlerCtx, "source"> => ({
  requestId: crypto.randomUUID(),
  sid: rc.sid,
  did: rc.did,
  ip: rc.ip,
  store: rc.store,
  params,
  reads: new Map(),
});

const fill = (path: string, params: Record<string, string>) =>
  path.replace(/:([A-Za-z]+)/g, (_m, k: string) => encodeURIComponent(params[k] ?? `:${k}`));

/**
 * Call a handler in-process exactly as the HTTP route would (same validation, same code), and
 * report the call to the API panel with `source: "chatbot"`.
 */
export async function runEndpoint<S extends z.ZodType | undefined, O>(
  rc: RunCtx,
  ep: EndpointDef<S, O>,
  input: unknown,
  params: Record<string, string> = {},
): Promise<HandlerResult<O | ApiErrorBody>> {
  let path = fill(ep.path, params);
  if (ep.method === "GET" && input && typeof input === "object" && Object.keys(input).length) {
    path += `?${new URLSearchParams(Object.entries(input as Record<string, string>).map(([k, v]) => [k, String(v)]))}`;
  }
  const { result, event } = await invoke(ep, hctx(rc, params), input, path);
  rc.emit(event);
  return result;
}

export const isError = (r: HandlerResult<unknown>): r is HandlerResult<ApiErrorBody> =>
  r.status >= 400;

/**
 * A paginated list endpoint, every page: follows `nextCursor` (100 a page) and returns one result with
 * all the rows, or the first error. Each page is its own call in the API panel, as it would be over HTTP.
 */
export async function runEndpointAll<S extends z.ZodType | undefined, O>(
  rc: RunCtx,
  ep: EndpointDef<S, O>,
  input: Record<string, unknown> = {},
  params: Record<string, string> = {},
): Promise<HandlerResult<O | ApiErrorBody>> {
  let cursor: string | null = null;
  let first: HandlerResult<O | ApiErrorBody> | null = null;
  const data: unknown[] = [];
  do {
    const page = await runEndpoint(
      rc,
      ep,
      { ...input, limit: 100, ...(cursor ? { cursor } : {}) },
      params,
    );
    if (isError(page)) return page;
    first ??= page;
    const body = page.body as { data: unknown[]; nextCursor?: string | null };
    data.push(...body.data);
    cursor = body.nextCursor ?? null;
  } while (cursor);
  const { nextCursor: _n, ...rest } = first!.body as Record<string, unknown>;
  void _n;
  return { ...first!, body: { ...rest, data } as O };
}
