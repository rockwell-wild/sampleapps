import { Redis } from "@upstash/redis";
import type { Store } from "./types";

/** Compare-and-delete, atomic on the server. */
const DEL_IF_EQUALS =
  'if redis.call("GET", KEYS[1]) == ARGV[1] then return redis.call("DEL", KEYS[1]) else return 0 end';

/** Compare-and-set on one hash field, atomic on the server. */
const HSET_IF_EQUALS =
  'if redis.call("HGET", KEYS[1], ARGV[1]) == ARGV[2] then redis.call("HSET", KEYS[1], ARGV[1], ARGV[3]) return 1 else return 0 end';

export function createUpstashStore(redis: Redis): Store {
  return {
    async hget(key, field) {
      const v = await redis.hget<unknown>(key, field);
      return v == null ? null : typeof v === "string" ? v : JSON.stringify(v);
    },
    async hgetall(key) {
      const raw = await redis.hgetall<Record<string, unknown>>(key);
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(raw ?? {})) {
        out[k] = typeof v === "string" ? v : JSON.stringify(v);
      }
      return out;
    },
    async hset(key, fields) {
      if (Object.keys(fields).length === 0) return;
      await redis.hset(key, fields);
    },
    async hdel(key, ...fields) {
      if (fields.length === 0) return;
      await redis.hdel(key, ...fields);
    },
    async hlen(key) {
      return redis.hlen(key);
    },
    async incrBy(key, by, ttlSeconds) {
      const p = redis.pipeline();
      p.incrby(key, by);
      p.expire(key, ttlSeconds, "NX");
      const [value] = await p.exec<[number, number]>();
      return value;
    },
    async get(key) {
      const v = await redis.get<unknown>(key);
      return v == null ? null : typeof v === "string" ? v : JSON.stringify(v);
    },
    async set(key, value, ttlSeconds) {
      await redis.set(key, value, { ex: ttlSeconds });
    },
    async del(...keys) {
      if (keys.length === 0) return;
      await redis.del(...keys);
    },
    async expire(key, ttlSeconds) {
      await redis.expire(key, ttlSeconds);
    },
    async setNx(key, value, ttlSeconds) {
      return (await redis.set(key, value, { nx: true, ex: ttlSeconds })) === "OK";
    },
    async hsetIfEquals(key, field, expected, value) {
      return Number(await redis.eval(HSET_IF_EQUALS, [key], [field, expected, value])) === 1;
    },
    async delIfEquals(key, value) {
      await redis.eval(DEL_IF_EQUALS, [key], [value]);
    },
    async getDel(key) {
      const v = await redis.getdel<unknown>(key);
      return v == null ? null : typeof v === "string" ? v : JSON.stringify(v);
    },
    async deleteByPrefix(prefix) {
      let cursor = "0";
      do {
        const [next, keys] = await redis.scan(cursor, { match: `${prefix}*`, count: 200 });
        if (keys.length) await redis.del(...keys);
        cursor = String(next);
      } while (cursor !== "0");
    },
  };
}
