import { NextResponse, after, type NextRequest } from "next/server";
import {
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  newSessionId,
  signSessionId,
  verifySessionCookie,
} from "@/lib/session/sign";

/**
 * Runs for /api/* and /quote-to-cash/*. Never for /family-tree (that app sets no cookies).
 * - Stamps a request id header.
 * - Verifies or mints the anonymous, HMAC-signed session cookie.
 * - Forwards a freshly minted id to the handler via `x-sid-new` (always overwritten here,
 *   so a client-supplied value can never reach a handler on a matched route).
 */
export async function proxy(req: NextRequest) {
  const requestHeaders = new Headers(req.headers);
  requestHeaders.delete("x-sid-new");
  const requestId = req.headers.get("x-request-id") ?? crypto.randomUUID();
  requestHeaders.set("x-request-id", requestId);

  const secret =
    process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 32
      ? process.env.SESSION_SECRET
      : process.env.NODE_ENV === "production"
        ? null
        : "dev-only-session-secret-not-for-production-use";

  let setCookie: string | null = null;
  if (secret) {
    const existing = await verifySessionCookie(req.cookies.get(SESSION_COOKIE)?.value, secret);
    if (!existing) {
      const id = newSessionId();
      requestHeaders.set("x-sid-new", id);
      setCookie = await signSessionId(id, secret);
    }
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
  if (setCookie) {
    res.cookies.set(SESSION_COOKIE, setCookie, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_TTL_SECONDS,
    });
  }
  return res;
}

export const config = {
  // Share-card images are fetched by link-preview bots: no session and no sample data for them.
  matcher: ["/api/:path*", "/quote-to-cash/((?!opengraph-image).*)", "/quote-to-cash"],
};
