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
  /** Set only if the key does not exist (Redis `SET NX EX`). True when this call set it. */
  setNx(key: string, value: string, ttlSeconds: number): Promise<boolean>;
  /**
   * Write a hash field only if it still holds `expected` (compare-and-set). True when written.
   * Used for record updates, so a write based on a stale read is refused instead of overwriting.
   */
  hsetIfEquals(key: string, field: string, expected: string, value: string): Promise<boolean>;
  /** Delete the key only if it still holds `value` (releases a lock this caller owns). */
  delIfEquals(key: string, value: string): Promise<void>;
  /** Read and delete in one step (Redis `GETDEL`): at most one caller gets the value. */
  getDel(key: string): Promise<string | null>;
  /** Delete every key beginning with the prefix (used by "Reset demo"). */
  deleteByPrefix(prefix: string): Promise<void>;
}
