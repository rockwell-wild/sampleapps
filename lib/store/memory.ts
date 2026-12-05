import type { Store } from "./types";

type Entry = { value: string | Map<string, string>; expiresAt: number | null };

export function createMemoryStore(now: () => number = Date.now): Store {
  const data = new Map<string, Entry>();

  const live = (key: string): Entry | undefined => {
    const e = data.get(key);
    if (!e) return undefined;
    if (e.expiresAt !== null && e.expiresAt <= now()) {
      data.delete(key);
      return undefined;
    }
    return e;
  };

  const hash = (key: string, create: boolean): Map<string, string> | undefined => {
    const e = live(key);
    if (e) {
      if (typeof e.value === "string") throw new Error("WRONGTYPE");
      return e.value;
    }
    if (!create) return undefined;
    const m = new Map<string, string>();
    data.set(key, { value: m, expiresAt: null });
    return m;
  };

  return {
    async hget(key, field) {
      return hash(key, false)?.get(field) ?? null;
    },
    async hgetall(key) {
      return Object.fromEntries(hash(key, false) ?? []);
    },
    async hset(key, fields) {
      const m = hash(key, true)!;
      for (const [f, v] of Object.entries(fields)) m.set(f, v);
    },
    async hdel(key, ...fields) {
      const m = hash(key, false);
      for (const f of fields) m?.delete(f);
    },
    async hlen(key) {
      return hash(key, false)?.size ?? 0;
    },
    async incrBy(key, by, ttlSeconds) {
      const e = live(key);
      const current = e && typeof e.value === "string" ? Number(e.value) : 0;
      const next = current + by;
      data.set(key, {
        value: String(next),
        expiresAt: e ? e.expiresAt : now() + ttlSeconds * 1000,
      });
      return next;
    },
    async get(key) {
      const e = live(key);
      return e && typeof e.value === "string" ? e.value : null;
    },
    async set(key, value, ttlSeconds) {
      data.set(key, { value, expiresAt: now() + ttlSeconds * 1000 });
    },
    async del(...keys) {
      for (const k of keys) data.delete(k);
    },
    async expire(key, ttlSeconds) {
      const e = live(key);
      if (e) e.expiresAt = now() + ttlSeconds * 1000;
    },
    async setNx(key, value, ttlSeconds) {
      if (live(key)) return false;
      data.set(key, { value, expiresAt: now() + ttlSeconds * 1000 });
      return true;
    },
    async hsetIfEquals(key, field, expected, value) {
      const m = hash(key, false);
      if (m?.get(field) !== expected) return false;
      m.set(field, value);
      return true;
    },
    async delIfEquals(key, value) {
      const e = live(key);
      if (e && e.value === value) data.delete(key);
    },
    async getDel(key) {
      const e = live(key);
      if (!e || typeof e.value !== "string") return null;
      data.delete(key);
      return e.value;
    },
    async deleteByPrefix(prefix) {
      for (const k of [...data.keys()]) if (k.startsWith(prefix)) data.delete(k);
    },
  };
}
