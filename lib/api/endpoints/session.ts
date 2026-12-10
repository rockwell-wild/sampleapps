import "server-only";
import { defineEndpoint, json } from "@/lib/api/endpoint";
import { ApiError } from "@/lib/api/errors";
import { can } from "@/lib/access/enforce";
import { markBlank } from "@/lib/seed/bootstrap";
import { SESSION_TTL_SECONDS } from "@/lib/session/sign";
import { markShared } from "@/lib/workspace";
import { z } from "zod";
import { ok } from "@/lib/api/responses/kit";

/** GET /api/v1/session: confirms the anonymous session and reports its TTL. */
export const getSession = defineEndpoint({
  name: "session.get",
  method: "GET",
  path: "/api/v1/session",
  output: z.strictObject({
    session: z.strictObject({ id: z.string(), ttlSeconds: z.number().int() }),
  }),
  async run(ctx) {
    const meta = await ctx.store.hget(`s:${ctx.sid}:meta`, "createdAt");
    if (!meta) {
      await ctx.store.hset(`s:${ctx.sid}:meta`, { createdAt: String(Date.now()) });
    }
    await ctx.store.expire(`s:${ctx.sid}:meta`, SESSION_TTL_SECONDS);
    return json({
      session: { id: ctx.sid.slice(0, 6), ttlSeconds: SESSION_TTL_SECONDS },
    });
  },
});

/**
 * POST /api/v1/session/reset: deletes all of this session's records and leaves it blank ("Reset to
 * blank"). Open on a workspace of one's own. On a shared workspace it wipes every device's data, so it
 * needs setup rights there: a Read Only device cannot clear what a colleague is working on.
 */
export const resetSession = defineEndpoint({
  name: "session.reset",
  method: "POST",
  path: "/api/v1/session/reset",
  output: ok,
  async run(ctx) {
    // A shared workspace stays shared: the other devices see it go blank instead of losing the link.
    const shared = (await ctx.store.hget(`s:${ctx.sid}:meta`, "shared")) === "1";
    if (shared && !(await can(ctx, "setup:manage")))
      throw new ApiError(
        403,
        "forbidden",
        "This workspace is shared, so resetting it clears every device. Only a profile that can change setup (System Administrator) can do that. Change it with Run as, or leave the workspace first.",
        { permission: "setup:manage" },
      );
    await ctx.store.deleteByPrefix(`s:${ctx.sid}:`);
    await markBlank(ctx);
    if (shared) await markShared(ctx);
    return json({ ok: true });
  },
});
