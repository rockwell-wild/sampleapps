/**
 * Anonymous session cookie: `<id>.<sig>` where sig = HMAC-SHA256(secret, id), base64url.
 * Uses Web Crypto only, so it runs in the proxy and in route handlers.
 */

export const SESSION_COOKIE = "sid";
/** Per-browser id. Not secret and not a credential: it only says which device a choice (Run as) belongs to. */
export const DEVICE_COOKIE = "did";
export const DEVICE_ID_RE = /^[A-Za-z0-9_-]{22}$/;
export const SESSION_TTL_SECONDS = 60 * 60 * 24;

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

export function newSessionId(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
}

export async function signSessionId(id: string, secret: string): Promise<string> {
  return `${id}.${await hmac(secret, id)}`;
}

/** Returns the session id if the cookie value is well-formed and correctly signed. */
export async function verifySessionCookie(
  value: string | undefined | null,
  secret: string,
): Promise<string | null> {
  if (!value) return null;
  const dot = value.indexOf(".");
  if (dot !== 22) return null;
  const id = value.slice(0, dot);
  const sig = value.slice(dot + 1);
  if (!ID_RE.test(id) || sig.length > 64) return null;
  const expected = await hmac(secret, id);
  return timingSafeEqual(sig, expected) ? id : null;
}
