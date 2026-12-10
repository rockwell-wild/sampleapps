import "server-only";
import { sessionSecret } from "@/lib/env";
import {
  DEVICE_COOKIE,
  DEVICE_ID_RE,
  LEGACY_DEVICE_COOKIE,
  LEGACY_SESSION_COOKIE,
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  signSessionId,
  verifySessionCookie,
} from "./sign";

/** The Set-Cookie value that attaches a browser to a workspace (same attributes the proxy uses). */
export async function sessionCookieHeader(sid: string): Promise<string | null> {
  const secret = sessionSecret();
  if (!secret) return null;
  const value = await signSessionId(sid, secret);
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}${secure}`;
}

export const HEADER_NEW_SESSION = "x-sid-new";

function readCookie(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

export interface ResolvedSession {
  sid: string;
  isNew: boolean;
  /** This browser. Several devices can share one `sid` (a shared workspace), each with its own `did`. */
  did: string;
}

/**
 * The proxy mints a session cookie for /api and /quote-to-cash and, for that same request,
 * forwards the new id in `x-sid-new` (always overwritten by the proxy, never client-controlled
 * on matched routes). Otherwise the signed cookie is verified here independently.
 * Returns null when SESSION_SECRET is missing in production (fail closed).
 */
export async function resolveSession(req: Request): Promise<ResolvedSession | null> {
  const secret = sessionSecret();
  if (!secret) return null;
  const header = req.headers.get("cookie");
  // The prefixed name first; the bare one only while browsers still carry it (the proxy replaces it).
  const fromCookie =
    (await verifySessionCookie(readCookie(header, SESSION_COOKIE), secret)) ??
    (SESSION_COOKIE !== LEGACY_SESSION_COOKIE
      ? await verifySessionCookie(readCookie(header, LEGACY_SESSION_COOKIE), secret)
      : null);
  const dc =
    readCookie(header, DEVICE_COOKIE) ??
    (DEVICE_COOKIE !== LEGACY_DEVICE_COOKIE ? readCookie(header, LEGACY_DEVICE_COOKIE) : undefined);
  const dm = req.headers.get("x-did-new");
  const did = dc && DEVICE_ID_RE.test(dc) ? dc : dm && DEVICE_ID_RE.test(dm) ? dm : "";
  if (fromCookie) return { sid: fromCookie, isNew: false, did };
  const minted = req.headers.get(HEADER_NEW_SESSION);
  if (minted && /^[A-Za-z0-9_-]{22}$/.test(minted)) return { sid: minted, isNew: true, did };
  return null;
}
