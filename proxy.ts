import { NextResponse, after, type NextRequest } from "next/server";
import {
  DEVICE_COOKIE,
  DEVICE_ID_RE,
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  newSessionId,
  signSessionId,
  verifySessionCookie,
} from "@/lib/session/sign";
import { appCsp, cspHeaderName, themeScriptSource } from "@/lib/csp";

/**
 * Runs for /api/*, /quote-to-cash/* and /api-panel. Never for /family-tree (that app sets no cookies).
 * - Sets the nonce-based Content-Security-Policy on the dynamic pages (the request copy is what lets Next
 *   put the nonce on its own scripts, so those pages must render per request).
 * - Stamps a request id header.
 * - Verifies or mints the anonymous, HMAC-signed session cookie.
 * - Forwards a freshly minted id to the handler via `x-sid-new` (always overwritten here,
 *   so a client-supplied value can never reach a handler on a matched route).
 */
export async function proxy(req: NextRequest) {
  const requestHeaders = new Headers(req.headers);
  requestHeaders.delete("x-sid-new");
  requestHeaders.delete("x-did-new");
  const requestId = req.headers.get("x-request-id") ?? crypto.randomUUID();
  requestHeaders.set("x-request-id", requestId);

  const path = req.nextUrl.pathname;
  const isPage = !path.startsWith("/api/");
  // Only the app itself has a session; the pop-out API panel page just needs the policy.
  const hasSession = path.startsWith("/api/") || path.startsWith("/quote-to-cash");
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

  let setCookie: string | null = null;
  if (secret && hasSession) {
    const existing = await verifySessionCookie(req.cookies.get(SESSION_COOKIE)?.value, secret);
    if (!existing) {
      const id = newSessionId();
      requestHeaders.set("x-sid-new", id);
      setCookie = await signSessionId(id, secret);
    }
  }

  let deviceCookie: string | null = null;
  if (hasSession && !DEVICE_ID_RE.test(req.cookies.get(DEVICE_COOKIE)?.value ?? "")) {
    deviceCookie = newSessionId();
    requestHeaders.set("x-did-new", deviceCookie);
  }

  // A brand-new visitor opening a page: start loading their sample data now, so it is ready (or nearly)
  // by the time the app makes its first API call.
  const newSid = requestHeaders.get("x-sid-new");
  if (newSid && !req.nextUrl.pathname.startsWith("/api/")) {
    after(async () => {
      const { warmSession } = await import("@/lib/seed/warm");
      await warmSession(newSid);
    });
  }

  const res = NextResponse.next({ request: { headers: requestHeaders } });
  res.headers.set("x-request-id", requestId);
  if (csp) res.headers.set(cspHeaderName(), csp);
  if (setCookie) {
    res.cookies.set(SESSION_COOKIE, setCookie, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_TTL_SECONDS,
    });
  }
  if (deviceCookie) {
    res.cookies.set(DEVICE_COOKIE, deviceCookie, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
    });
  }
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
