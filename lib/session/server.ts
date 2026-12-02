import "server-only";
import { sessionSecret } from "@/lib/env";
import { SESSION_COOKIE, verifySessionCookie } from "./sign";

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
  const fromCookie = await verifySessionCookie(
    readCookie(req.headers.get("cookie"), SESSION_COOKIE),
    secret,
  );
  if (fromCookie) return { sid: fromCookie, isNew: false };
  const minted = req.headers.get(HEADER_NEW_SESSION);
  if (minted && /^[A-Za-z0-9_-]{22}$/.test(minted)) return { sid: minted, isNew: true };
  return null;
}
