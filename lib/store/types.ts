/**
 * Minimal key/value surface the app needs. Two implementations: Upstash Redis
 * (production) and an in-memory map (tests, local dev, CI).
 *
 * Session data layout: one hash per record kind, `s:{sid}:{kind}`, field = record id,
 * value = JSON string. Every write refreshes the TTL on all session keys.
 */
export interface Store {
  hget(key: string, field: string): Promise<string | null>;
  hgetall(key: string): Promise<Record<string, string>>;
  hset(key: string, fields: Record<string, string>): Promise<void>;
  hdel(key: string, ...fields: string[]): Promise<void>;
  hlen(key: string): Promise<number>;
  /** Atomically increment and return the new value, setting a TTL on first creation. */
  incrBy(key: string, by: number, ttlSeconds: number): Promise<number>;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  del(...keys: string[]): Promise<void>;
  expire(key: string, ttlSeconds: number): Promise<void>;
  /** Delete every key beginning with the prefix (used by "Reset demo"). */
  deleteByPrefix(prefix: string): Promise<void>;
}
