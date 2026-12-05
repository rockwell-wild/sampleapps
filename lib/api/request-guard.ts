import { ApiError } from "./errors";

/**
 * Refuses a request another site made with this visitor's cookies (review finding P2-2). Browsers
 * send `Sec-Fetch-Site` on every request: only `same-origin` and `none` (opened directly, for example
 * a bookmark) are accepted, so a sibling subdomain (`same-site`) cannot forge writes and a link from
 * another site cannot trigger a GET with side effects. Clients that send no `Sec-Fetch-Site` are
 * checked on `Origin` when they send one; scripts and curl send neither and are not browsers holding
 * a visitor's cookie.
 */
export function assertSameOrigin(req: Request): void {
  const site = req.headers.get("sec-fetch-site");
  if (site !== null) {
    if (site === "same-origin" || site === "none") return;
    throw crossSite();
  }
  const origin = req.headers.get("origin");
  if (origin === null) return;
  let host: string | null = null;
  try {
    host = new URL(origin).host;
  } catch {
    // "null" (sandboxed frames, some redirects) and anything else unparseable
  }
  if (host !== new URL(req.url).host) throw crossSite();
}

const crossSite = () =>
  new ApiError(403, "bad_origin", "Requests from other sites are not accepted");

/**
 * A body must be declared as JSON. An HTML form can post `text/plain` whose content happens to parse
 * as JSON without a CORS preflight; requiring `application/json` closes that path.
 */
export function assertJsonContentType(req: Request): void {
  const type = req.headers.get("content-type") ?? "";
  if (!/^application\/json\s*(;|$)/i.test(type))
    throw new ApiError(415, "unsupported_media_type", "Send the body as application/json");
}
