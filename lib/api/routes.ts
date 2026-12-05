import "server-only";
import { toRoute, type EndpointDef, type RouteCtx } from "./endpoint";
import { HEADER_REQUEST_ID, type ApiErrorBody } from "./types";

/**
 * Next answers a method a route file does not export with an empty 405 (no body, no `Allow`), and a
 * path with no route file with its HTML 404 page. Every `/api/*` route file exports all methods through
 * this module instead, so callers always get the API's JSON error shape, and every 405 carries the
 * `Allow` header RFC 9110 requires. `tests/unit/api-routes-contract.test.ts` walks every route file.
 */

export const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const;
export type Method = (typeof METHODS)[number];
type Handler = (req: Request, ctx?: RouteCtx) => Promise<Response> | Response;
/** What a route file mounts: an endpoint definition, whatever its input and output types. */
type Def = Pick<EndpointDef<undefined, unknown>, "name" | "method" | "path">;
type Writable = Exclude<Method, "HEAD" | "OPTIONS">;

/** The methods a route answers, as listed in `Allow`: HEAD follows GET, OPTIONS is always answered. */
export function allowedMethods(implemented: readonly Writable[]): Method[] {
  const set = new Set<Method>([...implemented, "OPTIONS"]);
  if (set.has("GET")) set.add("HEAD");
  return METHODS.filter((m) => set.has(m));
}

export function jsonError(
  req: Request,
  status: number,
  code: string,
  message: string,
  headers: Record<string, string> = {},
): Response {
  const requestId = req.headers.get(HEADER_REQUEST_ID) ?? crypto.randomUUID();
  const body: ApiErrorBody = { error: { code, message, requestId } };
  return new Response(req.method === "HEAD" ? null : JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      [HEADER_REQUEST_ID]: requestId,
      ...headers,
    },
  });
}

/** Handlers for every method a route does not implement: JSON 405s, and OPTIONS with the real `Allow`. */
export function otherMethods(
  implemented: readonly Writable[],
): Record<Method, Handler | undefined> {
  const allow = allowedMethods(implemented).join(", ");
  const notAllowed: Handler = (req) =>
    jsonError(
      req,
      405,
      "method_not_allowed",
      `${req.method} is not supported here. Use ${allow}.`,
      {
        allow,
      },
    );
  const out = {} as Record<Method, Handler | undefined>;
  for (const m of METHODS) out[m] = implemented.includes(m as Writable) ? undefined : notAllowed;
  // HEAD on a GET route runs GET, as Next does on its own (the body is dropped by the server).
  out.HEAD = undefined;
  if (!implemented.includes("GET")) out.HEAD = notAllowed;
  out.OPTIONS = () => new Response(null, { status: 204, headers: { allow } });
  return out;
}

/**
 * Every method for one route file: the endpoints it serves, plus JSON 405s for the rest.
 * Refuses at import time when an endpoint is mounted under a method other than its own.
 */
export function routes(map: Partial<Record<Writable, Def>>): Record<Method, Handler | undefined> {
  const implemented = Object.keys(map) as Writable[];
  const out = otherMethods(implemented);
  for (const m of implemented) {
    const def = map[m]!;
    if (def.method !== m)
      throw new Error(`Endpoint ${def.name} is ${def.method}, but is mounted as ${m}`);
    // The definition is a full EndpointDef; its own input and output types do not matter here.
    out[m] = toRoute(def as never) as Handler;
  }
  if (out.GET) out.HEAD = out.GET;
  return out;
}
