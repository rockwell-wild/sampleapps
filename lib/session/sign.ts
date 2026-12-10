/**
 * Anonymous session cookie: `<id>.<issuedAt>.<sig>` where sig = HMAC-SHA256(secret, `<id>.<issuedAt>`),
 * base64url, and issuedAt is in seconds. Uses Web Crypto only, so it runs in the proxy and in route
 * handlers.
 *
 * In production the cookies carry the `__Host-` prefix, so the browser only accepts them over HTTPS,
 * for the whole site, from this host (no `Domain`): a sibling subdomain cannot set or replace them.
 * Local runs over plain HTTP keep the bare names, which the prefix would not allow.
 */

const PRODUCTION = process.env.NODE_ENV === "production";

export const SESSION_COOKIE = PRODUCTION ? "__Host-sid" : "sid";
/** Per-browser id. Not secret and not a credential: it only says which device a choice (Run as) belongs to. */
export const DEVICE_COOKIE = PRODUCTION ? "__Host-did" : "did";
/** The names used before the prefix. Read (and replaced) during the switch, never written. */
export const LEGACY_SESSION_COOKIE = "sid";
export const LEGACY_DEVICE_COOKIE = "did";
/**
 * Values in the old format (`<id>.<sig>`, no issue time) are accepted until this date and then refused.
 * They were issued for 24 hours, so every real one has expired well before it.
 */
export const LEGACY_ACCEPTED_UNTIL = Date.UTC(2026, 11, 31);

export const DEVICE_ID_RE = /^[A-Za-z0-9_-]{22}$/;
export const SESSION_TTL_SECONDS = 60 * 60 * 24;
export const DEVICE_TTL_SECONDS = 60 * 60 * 24 * 30;
/** A session cookie older than this is issued again on the next request, so an active visitor keeps it. */
export const SESSION_REFRESH_AFTER_SECONDS = 60 * 60;
/** Clock difference tolerated for an issue time in the future. */
const CLOCK_SKEW_SECONDS = 5 * 60;

/** Attributes for both cookies. `__Host-` requires `Secure`, `Path=/` and no `Domain`. */
export function cookieAttributes(maxAge: number) {
  return { httpOnly: true, secure: PRODUCTION, sameSite: "lax" as const, path: "/", maxAge };
}

const enc = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(data));
  return toBase64Url(new Uint8Array(sig));
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const ID_RE = /^[A-Za-z0-9_-]{22}$/;
const IAT_RE = /^\d{1,12}$/;

export function newSessionId(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
}

export async function signSessionId(id: string, secret: string, now = Date.now()): Promise<string> {
  const iat = Math.floor(now / 1000);
  return `${id}.${iat}.${await hmac(secret, `${id}.${iat}`)}`;
}

export interface SessionCookie {
  id: string;
  /** When it was issued, in seconds; null for a value in the old format. */
  issuedAt: number | null;
}

/**
 * Reads a cookie value: the session id and its issue time if it is well formed, correctly signed and
 * not older than the session lifetime. Old-format values are accepted until `LEGACY_ACCEPTED_UNTIL`.
 */
export async function readSessionCookie(
  value: string | undefined | null,
  secret: string,
  now = Date.now(),
): Promise<SessionCookie | null> {
  if (!value || value.length > 120) return null;
  const parts = value.split(".");
  const id = parts[0]!;
  if (!ID_RE.test(id)) return null;
  if (parts.length === 2) {
    if (now >= LEGACY_ACCEPTED_UNTIL) return null;
    const sig = parts[1]!;
    if (sig.length > 64) return null;
    return timingSafeEqual(sig, await hmac(secret, id)) ? { id, issuedAt: null } : null;
  }
  if (parts.length !== 3 || !IAT_RE.test(parts[1]!)) return null;
  const iat = Number(parts[1]);
  const age = Math.floor(now / 1000) - iat;
  if (age > SESSION_TTL_SECONDS || age < -CLOCK_SKEW_SECONDS) return null;
  const sig = parts[2]!;
  if (sig.length > 64) return null;
  return timingSafeEqual(sig, await hmac(secret, `${id}.${parts[1]}`))
    ? { id, issuedAt: iat }
    : null;
}

/** Returns the session id if the cookie value is valid (see `readSessionCookie`). */
export async function verifySessionCookie(
  value: string | undefined | null,
  secret: string,
  now = Date.now(),
): Promise<string | null> {
  return (await readSessionCookie(value, secret, now))?.id ?? null;
}

/** True when the cookie should be issued again: an old-format value, or one older than an hour. */
export function needsRefresh(c: SessionCookie, now = Date.now()): boolean {
  return (
    c.issuedAt === null || Math.floor(now / 1000) - c.issuedAt >= SESSION_REFRESH_AFTER_SECONDS
  );
}

/* --------------------------- MCP session ids ---------------------------- */

/**
 * An MCP session id (`Mcp-Session-Id`) has the cookie's shape, `<id>.<issuedAt>.<sig>`, but its signature
 * covers a different message (`mcp:` first), so a session cookie is never accepted as an MCP session id
 * and an MCP session id is never accepted as a cookie. The id names the session's own workspace.
 */
const MCP_DOMAIN = "mcp:";

export async function signMcpSessionId(
  id: string,
  secret: string,
  now = Date.now(),
): Promise<string> {
  const iat = Math.floor(now / 1000);
  return `${id}.${iat}.${await hmac(secret, `${MCP_DOMAIN}${id}.${iat}`)}`;
}

/** The workspace id of a well-formed, correctly signed MCP session id younger than a session lifetime. */
export async function readMcpSessionId(
  value: string | undefined | null,
  secret: string,
  now = Date.now(),
): Promise<string | null> {
  if (!value || value.length > 120) return null;
  const parts = value.split(".");
  if (parts.length !== 3) return null;
  const [id, iatText, sig] = parts as [string, string, string];
  if (!ID_RE.test(id) || !IAT_RE.test(iatText) || sig.length > 64) return null;
  const age = Math.floor(now / 1000) - Number(iatText);
  if (age > SESSION_TTL_SECONDS || age < -CLOCK_SKEW_SECONDS) return null;
  return timingSafeEqual(sig, await hmac(secret, `${MCP_DOMAIN}${id}.${iatText}`)) ? id : null;
}
