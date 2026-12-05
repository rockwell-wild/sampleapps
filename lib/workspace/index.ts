import "server-only";
import type { HandlerCtx } from "@/lib/api/endpoint";
import { SESSION_TTL_SECONDS } from "@/lib/session/sign";

/**
 * A workspace is a session id. Two devices share one by holding the same signed `sid` cookie; each keeps
 * its own `did`, so Run as stays per device. Layout, all under the session prefix (so Reset clears it):
 *   s:{sid}:peers  did -> {"n": person name, "at": ms}   presence, refreshed by each device's poll
 *   s:{sid}:revs   did -> random token                    changes whenever that device writes
 * A device refreshes when the tokens of the OTHER devices change, so its own writes never reload it.
 */
export const JOIN_TTL_SECONDS = 600;
export const PRESENT_MS = 20_000;
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const JOIN_CODE_RE = /^[A-HJKMNP-Z2-9]{6}$/;

const peersKey = (sid: string) => `s:${sid}:peers`;
const revsKey = (sid: string) => `s:${sid}:revs`;
const metaKey = (sid: string) => `s:${sid}:meta`;
const codeKey = (code: string) => `ws:join:${code}`;

export function newJoinCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join("");
}

export async function createJoinCode(ctx: HandlerCtx): Promise<string> {
  const code = newJoinCode();
  await ctx.store.set(codeKey(code), ctx.sid, JOIN_TTL_SECONDS);
  await markShared(ctx);
  return code;
}

/** Single use: the code is gone as soon as it is read. Returns the workspace to join, or null. */
export async function redeemJoinCode(
  store: HandlerCtx["store"],
  code: string,
): Promise<string | null> {
  const sid = await store.get(codeKey(code));
  if (!sid) return null;
  await store.del(codeKey(code));
  return sid;
}

export async function markShared(ctx: Pick<HandlerCtx, "sid" | "store">): Promise<void> {
  await ctx.store.hset(metaKey(ctx.sid), { shared: "1" });
  await ctx.store.expire(metaKey(ctx.sid), SESSION_TTL_SECONDS);
}

/** Records that this device just wrote, so the others know to refresh. No-op for internal calls with no device. */
export async function markWrite(ctx: Pick<HandlerCtx, "sid" | "did" | "store">): Promise<void> {
  if (!ctx.did) return;
  if ((await ctx.store.hget(metaKey(ctx.sid), "shared")) !== "1") return;
  await ctx.store.hset(revsKey(ctx.sid), { [ctx.did]: crypto.randomUUID().slice(0, 8) });
  await ctx.store.expire(revsKey(ctx.sid), SESSION_TTL_SECONDS);
}

export interface WorkspaceStatus {
  shared: boolean;
  /** Changes when another device changes something. Compare for inequality only. */
  rev: string;
  /** Other devices seen in the last few seconds, by the person they run as. */
  peers: { name: string }[];
}

/** One poll: say "I am here as <name>", then report whether anyone else changed anything. */
export async function pollStatus(
  ctx: Pick<HandlerCtx, "sid" | "did" | "store">,
  name: string,
  now = Date.now(),
): Promise<WorkspaceStatus> {
  const shared = (await ctx.store.hget(metaKey(ctx.sid), "shared")) === "1";
  if (!shared || !ctx.did) return { shared, rev: "", peers: [] };
  await ctx.store.hset(peersKey(ctx.sid), { [ctx.did]: JSON.stringify({ n: name, at: now }) });
  await ctx.store.expire(peersKey(ctx.sid), SESSION_TTL_SECONDS);
  const [peers, revs] = await Promise.all([
    ctx.store.hgetall(peersKey(ctx.sid)),
    ctx.store.hgetall(revsKey(ctx.sid)),
  ]);
  const others: { name: string }[] = [];
  for (const [did, raw] of Object.entries(peers)) {
    if (did === ctx.did) continue;
    try {
      const p = JSON.parse(raw) as { n: string; at: number };
      if (now - p.at < PRESENT_MS) others.push({ name: String(p.n).slice(0, 40) });
    } catch {
      /* ignore a malformed entry */
    }
  }
  const rev = Object.entries(revs)
    .filter(([did]) => did !== ctx.did)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([, t]) => t)
    .join(".");
  return { shared, rev, peers: others };
}
