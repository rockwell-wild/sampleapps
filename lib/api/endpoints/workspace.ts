import "server-only";
import { z } from "zod";
import { ApiError } from "@/lib/api/errors";
import { defineEndpoint, json, tooMany } from "@/lib/api/endpoint";
import { loadAccess } from "@/lib/access/enforce";
import { userName } from "@/lib/access/model";
import { consume } from "@/lib/rate-limit";
import { sessionCookieHeader } from "@/lib/session/server";
import { newSessionId } from "@/lib/session/sign";
import {
  JOIN_CODE_RE,
  JOIN_TTL_SECONDS,
  createJoinCode,
  pollStatus,
  redeemJoinCode,
} from "@/lib/workspace";

/**
 * GET /api/v1/workspace: is this workspace shared, did another device change anything, who is here.
 * The app polls it only while shared. It also says "this device is here" for the others.
 */
export const workspaceStatus = defineEndpoint({
  name: "workspace.status",
  method: "GET",
  path: "/api/v1/workspace",
  async run(ctx) {
    const meta = await ctx.store.hget(`s:${ctx.sid}:meta`, "shared");
    if (meta !== "1") return json({ shared: false, rev: "", peers: [] });
    const { state } = await loadAccess(ctx);
    return json(await pollStatus(ctx, userName(state.user)));
  },
});

/** POST /api/v1/workspace/share: a one-time code another device can enter to join this workspace. */
export const workspaceShare = defineEndpoint({
  name: "workspace.share",
  method: "POST",
  path: "/api/v1/workspace/share",
  async run(ctx) {
    const code = await createJoinCode(ctx);
    return json({ code, expiresInSeconds: JOIN_TTL_SECONDS });
  },
});

/**
 * POST /api/v1/workspace/join: enter a code and this browser moves onto that workspace (its own data
 * stays behind). Per-IP capped, single use, and the code expires.
 */
export const workspaceJoin = defineEndpoint({
  name: "workspace.join",
  method: "POST",
  path: "/api/v1/workspace/join",
  input: z.strictObject({
    code: z.string().trim().toUpperCase().regex(JOIN_CODE_RE, "Codes are 6 letters and numbers"),
  }),
  async run(ctx, input) {
    const limit = await consume("workspaceJoin", ctx.ip);
    if (!limit.ok) {
      const e = tooMany("workspaceJoin", limit);
      throw new ApiError(
        429,
        "rate_limited",
        "Too many tries. Wait a few minutes and try again.",
        e.details,
        e.headers,
      );
    }
    const sid = await redeemJoinCode(ctx.store, input.code);
    if (!sid) throw new ApiError(404, "not_found", "That code is not valid or has expired.");
    const cookie = await sessionCookieHeader(sid);
    if (!cookie) throw new ApiError(503, "not_configured", "Service temporarily unavailable");
    return { status: 200, body: { joined: true }, cookies: [cookie] };
  },
});

/** POST /api/v1/workspace/leave: this browser goes back to a workspace of its own. */
export const workspaceLeave = defineEndpoint({
  name: "workspace.leave",
  method: "POST",
  path: "/api/v1/workspace/leave",
  async run() {
    const cookie = await sessionCookieHeader(newSessionId());
    if (!cookie) throw new ApiError(503, "not_configured", "Service temporarily unavailable");
    return { status: 200, body: { left: true }, cookies: [cookie] };
  },
});
