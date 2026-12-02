import "server-only";

/**
 * Server-side environment access. Nothing here may be imported by client code.
 * Secrets (GROQ_API_KEY, SESSION_SECRET, Redis tokens) are read lazily and never logged.
 */

const DEV_SESSION_SECRET = "dev-only-session-secret-not-for-production-use";

export const isProd = (): boolean => process.env.NODE_ENV === "production";

/** Explicit opt-in for the in-memory store/limiter (local dev, tests, CI). */
export const allowMemoryStore = (): boolean => process.env.ALLOW_MEMORY_STORE === "1" || !isProd();

export function redisCredentials(): { url: string; token: string } | null {
  const url = process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN;
  return url && token ? { url, token } : null;
}

/** Returns null when unset in production, so callers can fail closed. */
export function sessionSecret(): string | null {
  const secret = process.env.SESSION_SECRET;
  if (secret && secret.length >= 32) return secret;
  return isProd() ? null : DEV_SESSION_SECRET;
}
