import "server-only";
import type { HandlerCtx } from "@/lib/api/endpoint";
import { SESSION_TTL_SECONDS } from "@/lib/session/sign";
import { seedSample } from "./index";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const metaKey = (sid: string) => `s:${sid}:meta`;

/** Preloading is on unless DEMO_PRELOAD=0 (tests turn it off so each starts from a blank session). */
export const preloadEnabled = () => process.env.DEMO_PRELOAD !== "0";

/**
 * A new session starts with the example portfolio and closed-won deals already loaded, so there is
 * something to look at straight away. Runs once per session: an atomic counter picks one request to
 * seed while concurrent first requests wait for it. "Reset to blank" marks the session as done so
 * it is not seeded again.
 */
export async function ensureBootstrapped(ctx: HandlerCtx): Promise<void> {
  if (!preloadEnabled()) return;
  const meta = metaKey(ctx.sid);
  if ((await ctx.store.hget(meta, "boot")) === "done") return;
  const turn = await ctx.store.incrBy(`s:${ctx.sid}:bootlatch`, 1, SESSION_TTL_SECONDS);
  if (turn === 1) {
    try {
      await seedSample(ctx, "portfolio");
      await seedSample(ctx, "deals");
    } catch (e) {
      console.error("[bootstrap] preload failed", {
        requestId: ctx.requestId,
        error: e instanceof Error ? `${e.name}: ${e.message}` : "unknown",
      });
    } finally {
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
