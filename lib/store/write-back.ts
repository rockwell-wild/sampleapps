import type { Store } from "./types";

/** Hash writes are flushed in requests of at most this many bytes (well under Upstash's request cap). */
const FLUSH_CHUNK_BYTES = 512 * 1024;

interface HashState {
  /** The stored hash, read once on first use. */
  base: Record<string, string>;
  sets: Map<string, string>;
  dels: Set<string>;
}

interface StringState {
  /** What is stored, read once on first use (null: no such key). */
  base: string | null;
  value: string | null;
  /** Set to a value here (`set`, or `setNx` that took): written as such at flush. */
  write?: { ttl: number; nx: boolean; value: string };
  /** Net increments since `base` (or since `write`), sent as one INCRBY. */
  delta: number;
  /** The TTL the increments asked for (the store sets it only on a key that has none). */
  ttl?: number;
}

/**
 * A write-back view of a store for one request that is the only writer of the keys it touches. Each
 * hash or string key is read from `base` once, every write after that stays in memory, and `flush`
 * sends the result: per key, one HDEL and HSET (chunked) or one SET and INCRBY, all keys in parallel,
 * then one EXPIRE per key. Reads see the buffered writes, and compare-and-set and set-if-absent are
 * decided against them, so code written for the store works unchanged.
 *
 * Seeding a new session uses it: the boot latch makes the seeding request the session's only writer,
 * and seeding through the plain store cost about 650 sequential round trips (40 s at 60 ms each).
 * Counters are flushed as increments, not values, so a concurrent increment is still added correctly.
 * Locks and read-and-delete (`delIfEquals`, `getDel`) pass straight through.
 */
export function writeBackStore(base: Store): { store: Store; flush: () => Promise<void> } {
  const hashes = new Map<string, HashState>();
  const strings = new Map<string, StringState>();
  const ttls = new Map<string, number>();

  const hash = async (k: string) => {
    let h = hashes.get(k);
    if (!h) {
      h = { base: await base.hgetall(k), sets: new Map(), dels: new Set() };
      hashes.set(k, h);
    }
    return h;
  };
  const read = (h: HashState, f: string) =>
    h.sets.get(f) ?? (h.dels.has(f) ? null : (h.base[f] ?? null));
  const view = (h: HashState) => {
    const out: Record<string, string> = {};
    for (const [f, v] of Object.entries(h.base)) if (!h.dels.has(f)) out[f] = v;
    for (const [f, v] of h.sets) out[f] = v;
    return out;
  };
  const str = async (k: string) => {
    let s = strings.get(k);
    if (!s) {
      const v = await base.get(k);
      s = { base: v, value: v, delta: 0 };
      strings.set(k, s);
    }
    return s;
  };
  /** Forget a key entirely: it was deleted in `base`, so reads must start from scratch. */
  const forget = (k: string) => {
    hashes.set(k, { base: {}, sets: new Map(), dels: new Set() });
    strings.set(k, { base: null, value: null, delta: 0 });
    ttls.delete(k);
  };

  const store: Store = {
    async hget(k, f) {
      return read(await hash(k), f);
    },
    async hgetall(k) {
      return view(await hash(k));
    },
    async hset(k, fields) {
      const h = await hash(k);
      for (const [f, v] of Object.entries(fields)) {
        h.sets.set(f, v);
        h.dels.delete(f);
      }
    },
    async hdel(k, ...fields) {
      const h = await hash(k);
      for (const f of fields) {
        h.sets.delete(f);
        h.dels.add(f);
      }
    },
    async hlen(k) {
      return Object.keys(view(await hash(k))).length;
    },
    async hsetIfEquals(k, f, expected, value) {
      const h = await hash(k);
      if (read(h, f) !== expected) return false;
      h.sets.set(f, value);
      h.dels.delete(f);
      return true;
    },
    async get(k) {
      return (await str(k)).value;
    },
    async set(k, value, ttl) {
      const s = await str(k);
      s.value = value;
      s.write = { ttl, nx: false, value };
      s.delta = 0;
    },
    async setNx(k, value, ttl) {
      const s = await str(k);
      if (s.value !== null) return false;
      s.value = value;
      s.write = { ttl, nx: true, value };
      s.delta = 0;
      return true;
    },
    async incrBy(k, by, ttl) {
      const s = await str(k);
      const n = Number(s.value ?? 0) + by;
      s.ttl = ttl;
      s.value = String(n);
      s.delta += by;
      return n;
    },
    async expire(k, ttl) {
      ttls.set(k, ttl);
    },
    async del(...keys) {
      for (const k of keys) forget(k);
      await base.del(...keys);
    },
    async deleteByPrefix(prefix) {
      for (const k of [...hashes.keys(), ...strings.keys()]) if (k.startsWith(prefix)) forget(k);
      await base.deleteByPrefix(prefix);
    },
    async delIfEquals(k, value) {
      strings.delete(k);
      await base.delIfEquals(k, value);
    },
    async getDel(k) {
      strings.delete(k);
      return base.getDel(k);
    },
  };

  async function flushHash(k: string, h: HashState) {
    if (h.dels.size) await base.hdel(k, ...h.dels);
    let chunk: Record<string, string> = {};
    let bytes = 0;
    for (const [f, v] of h.sets) {
      if (bytes > 0 && bytes + v.length > FLUSH_CHUNK_BYTES) {
        await base.hset(k, chunk);
        chunk = {};
        bytes = 0;
      }
      chunk[f] = v;
      bytes += f.length + v.length;
    }
    if (bytes > 0) await base.hset(k, chunk);
  }

  async function flushString(k: string, s: StringState) {
    if (s.write) {
      if (s.write.nx) await base.setNx(k, s.write.value, s.write.ttl);
      else await base.set(k, s.write.value, s.write.ttl);
    }
    if (s.delta !== 0) await base.incrBy(k, s.delta, s.ttl ?? s.write?.ttl ?? 1);
  }

  async function flush() {
    await Promise.all([
      ...[...hashes].map(([k, h]) => flushHash(k, h)),
      ...[...strings].map(([k, s]) => flushString(k, s)),
    ]);
    await Promise.all([...ttls].map(([k, t]) => base.expire(k, t)));
    hashes.clear();
    strings.clear();
    ttls.clear();
  }

  return { store, flush };
}
