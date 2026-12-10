import { NextResponse, type NextRequest } from "next/server";
import {
  DEVICE_COOKIE,
  DEVICE_ID_RE,
  DEVICE_TTL_SECONDS,
  LEGACY_DEVICE_COOKIE,
  LEGACY_SESSION_COOKIE,
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  cookieAttributes,
  needsRefresh,
  newSessionId,
  readSessionCookie,
  signSessionId,
} from "@/lib/session/sign";
import { CSP_REPORT_PATH, appCsp, cspHeaderName, themeScriptSource } from "@/lib/csp";
import { requestIdFrom } from "@/lib/api/request-id";

/** Served by app/api/mcp/route.ts. */
const MCP_PATH = "/api/mcp";

/**
 * Runs for /api/*, /quote-to-cash/* and /api-panel. Never for /family-tree (that app sets no cookies).
 * - Sets the nonce-based Content-Security-Policy on the dynamic pages (the request copy is what lets Next
 *   put the nonce on its own scripts, so those pages must render per request).
 * - Stamps a request id header.
 * - Verifies or mints the anonymous, HMAC-signed session cookie, and issues it again once it is an hour
 *   old, so it lasts as long as the visitor is active (it carries its issue time, and expires 24 hours
 *   after it). A cookie under the old unprefixed name is moved to the `__Host-` name and removed.
 * - Forwards a freshly minted id to the handler via `x-sid-new` (always overwritten here,
 *   so a client-supplied value can never reach a handler on a matched route).
 */
export async function proxy(req: NextRequest) {
  const requestHeaders = new Headers(req.headers);
  requestHeaders.delete("x-sid-new");
  requestHeaders.delete("x-did-new");
  const requestId = requestIdFrom(req.headers);
  requestHeaders.set("x-request-id", requestId);

  const path = req.nextUrl.pathname;
  const isPage = !path.startsWith("/api/");
  // Only the app itself has a session; the pop-out API panel page just needs the policy, and browsers
  // post violation reports without cookies, so a report must not mint one.
  // The MCP endpoint keys its workspace on a signed Mcp-Session-Id header instead, and sets no cookies.
  const hasSession =
    (path.startsWith("/api/") && path !== CSP_REPORT_PATH && path !== MCP_PATH) ||
    path.startsWith("/quote-to-cash");
  let csp: string | null = null;
  if (isPage) {
    const nonce = btoa(crypto.randomUUID());
    csp = appCsp(nonce, await themeScriptSource());
    requestHeaders.set("x-nonce", nonce);
    requestHeaders.set(cspHeaderName(), csp);
  }

  const secret =
    process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 32
      ? process.env.SESSION_SECRET
      : process.env.NODE_ENV === "production"
        ? null
        : "dev-only-session-secret-not-for-production-use";

  const renamed = SESSION_COOKIE !== LEGACY_SESSION_COOKIE;
  const dropLegacy: string[] = [];

  let setCookie: string | null = null;
  if (secret && hasSession) {
    const current = await readSessionCookie(req.cookies.get(SESSION_COOKIE)?.value, secret);
    const legacy =
      !current && renamed
        ? await readSessionCookie(req.cookies.get(LEGACY_SESSION_COOKIE)?.value, secret)
        : null;
    const existing = current ?? legacy;
    if (!existing) {
      const id = newSessionId();
      requestHeaders.set("x-sid-new", id);
      setCookie = await signSessionId(id, secret);
    } else if (legacy || needsRefresh(existing)) {
      setCookie = await signSessionId(existing.id, secret);
    }
    if (renamed && req.cookies.has(LEGACY_SESSION_COOKIE)) dropLegacy.push(LEGACY_SESSION_COOKIE);
  }

  let deviceCookie: string | null = null;
  if (hasSession && !DEVICE_ID_RE.test(req.cookies.get(DEVICE_COOKIE)?.value ?? "")) {
    // Keep the device id a browser already has under the old name: pending confirmations are tied to it.
    const legacy = renamed ? req.cookies.get(LEGACY_DEVICE_COOKIE)?.value : undefined;
    if (legacy && DEVICE_ID_RE.test(legacy)) deviceCookie = legacy;
    else {
      deviceCookie = newSessionId();
      requestHeaders.set("x-did-new", deviceCookie);
    }
  }
  if (hasSession && renamed && req.cookies.has(LEGACY_DEVICE_COOKIE))
    dropLegacy.push(LEGACY_DEVICE_COOKIE);

  // No store access here: a page view (a crawler, a link preview, a script in a loop) costs nothing.
  // The example data loads on the session's first API call, which is rate limited (lib/seed/bootstrap.ts).

  const res = NextResponse.next({ request: { headers: requestHeaders } });
  res.headers.set("x-request-id", requestId);
  if (csp) res.headers.set(cspHeaderName(), csp);
  if (setCookie) res.cookies.set(SESSION_COOKIE, setCookie, cookieAttributes(SESSION_TTL_SECONDS));
  if (deviceCookie)
    res.cookies.set(DEVICE_COOKIE, deviceCookie, cookieAttributes(DEVICE_TTL_SECONDS));
  for (const name of dropLegacy) res.cookies.set(name, "", cookieAttributes(0));
  return res;
}

export const config = {
  // Share-card images are fetched by link-preview bots: no session and no sample data for them.
  matcher: [
    "/api/:path*",
    "/quote-to-cash/((?!opengraph-image).*)",
    "/quote-to-cash",
    "/api-panel",
  ],
};
