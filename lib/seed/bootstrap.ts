import "server-only";
import { seedStarterFlows } from "@/lib/obligations/engine";
import type { HandlerCtx } from "@/lib/api/endpoint";
import { consume } from "@/lib/rate-limit";
import { SESSION_TTL_SECONDS } from "@/lib/session/sign";
import type { Store } from "@/lib/store/types";
import { seedSample } from "./index";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const metaKey = (sid: string) => `s:${sid}:meta`;

/** Preloading is on unless DEMO_PRELOAD=0 (tests turn it off so each starts from a blank session). */
export const preloadEnabled = () => process.env.DEMO_PRELOAD !== "0";

/**
 * A store wrapper for bulk seeding. Seeding writes hundreds of records, and every write normally
 * refreshes a TTL and re-counts the record cap, which is cheap in memory but hundreds of network round
 * trips on Redis. Here the TTL refreshes are collapsed to one per key (flushed at the end) and the
 * cap count is read once per key then tracked locally (it may over-count a replaced record, which is
 * safe because the cap only needs to be a ceiling).
 */
function batchedStore(base: Store) {
  const ttls = new Map<string, number>();
  const lens = new Map<string, number>();
  const store: Store = {
    ...base,
    hget: (k, f) => base.hget(k, f),
    hgetall: (k) => base.hgetall(k),
    hdel: (k, ...f) => {
      lens.delete(k);
      return base.hdel(k, ...f);
    },
    del: (...k) => {
      for (const x of k) lens.delete(x);
      return base.del(...k);
    },
    deleteByPrefix: (p) => {
      lens.clear();
      return base.deleteByPrefix(p);
    },
    incrBy: (k, by, ttl) => base.incrBy(k, by, ttl),
    get: (k) => base.get(k),
    set: (k, v, ttl) => base.set(k, v, ttl),
    hset: async (k, fields) => {
      await base.hset(k, fields);
      const n = lens.get(k);
      if (n !== undefined) lens.set(k, n + Object.keys(fields).length);
    },
    hlen: async (k) => {
      const hit = lens.get(k);
      if (hit !== undefined) return hit;
      const n = await base.hlen(k);
      lens.set(k, n);
      return n;
    },
    expire: async (k, ttl) => {
      ttls.set(k, ttl);
    },
  };
  const flush = () => Promise.all([...ttls].map(([k, t]) => base.expire(k, t))).then(() => {});
  return { store, flush };
}

/**
 * A new session starts with the example portfolio and closed-won deals already loaded, so there is
 * something to look at straight away. Runs once per session, on its first API call (which has passed the
 * per-IP and per-session limits): an atomic counter picks one request to seed while concurrent first
 * requests wait for it. Seeding is also capped per IP (`sessionSeedIp`); over the cap the session starts
 * empty, and its pages offer to load the examples. "Reset to blank" marks the session as done so it is
 * not seeded again.
 */
export async function ensureBootstrapped(ctx: HandlerCtx): Promise<void> {
  if (!preloadEnabled()) return;
  const meta = metaKey(ctx.sid);
  if ((await ctx.store.hget(meta, "boot")) === "done") return;
  const turn = await ctx.store.incrBy(`s:${ctx.sid}:bootlatch`, 1, SESSION_TTL_SECONDS);
  if (turn === 1) {
    const batch = batchedStore(ctx.store);
    const seedCtx: HandlerCtx = { ...ctx, store: batch.store };
    try {
      const allowed = await consume("sessionSeedIp", ctx.ip);
      if (!allowed.ok) {
        console.warn("[bootstrap] example data skipped: per-IP limit", {
          requestId: ctx.requestId,
        });
        return;
      }
      await seedSample(seedCtx, "portfolio");
      await seedSample(seedCtx, "deals");
      await seedStarterFlows(seedCtx);
    } catch (e) {
      console.error("[bootstrap] preload failed", {
        requestId: ctx.requestId,
        error: e instanceof Error ? `${e.name}: ${e.message}` : "unknown",
      });
    } finally {
      await batch.flush().catch(() => {});
      await ctx.store.hset(meta, { boot: "done" });
      await ctx.store.expire(meta, SESSION_TTL_SECONDS);
    }
    return;
  }
  for (let i = 0; i < 100; i++) {
    if ((await ctx.store.hget(meta, "boot")) === "done") return;
    await wait(100);
  }
}

/** After "Reset to blank": mark the session as bootstrapped and seeded so nothing reloads by itself. */
export async function markBlank(ctx: HandlerCtx): Promise<void> {
  await ctx.store.hset(metaKey(ctx.sid), {
    createdAt: String(Date.now()),
    boot: "done",
    seeded: "1",
  });
  await ctx.store.expire(metaKey(ctx.sid), SESSION_TTL_SECONDS);
}
