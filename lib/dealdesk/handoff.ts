import "server-only";
import type { Store } from "@/lib/store/types";
import { impliedDiscountBps } from "@/lib/orders/implied-discount";
import type { Order } from "@/lib/orders/types";
import { MAX_MANUAL_DISCOUNT_BPS } from "@/lib/pricing/types";
import { SESSION_TTL_SECONDS } from "@/lib/session/sign";
import type { DiscountAsk } from "./request";

/**
 * A hand-off from a connected agent to a person. The MCP server never applies a discount; when a build
 * needs one (or any approval), its result carries a link to a review page where a person sees the order,
 * the customer's ask and the engine's preview, and applies the discount through the same planning and
 * handlers the chat confirmation card uses.
 *
 * The link is the capability: a random 128-bit id naming one order in one MCP workspace, kept for as long
 * as a workspace lives. The workspace id stays on the server; the page and its endpoints never send it.
 * Stored under its own prefix, not the session's, because the browser that opens it has its own session.
 */

export const HANDOFF_TTL_SECONDS = SESSION_TTL_SECONDS;
export const HANDOFF_ID_RE = /^[A-Za-z0-9_-]{22}$/;
export const HANDOFF_PATH = "/quote-to-cash/review";

const key = (id: string) => `dd:handoff:${id}`;

export interface Handoff {
  v: 1;
  /** The MCP workspace the order lives in. Never sent to a browser. */
  sid: string;
  orderId: string;
  orderNumber: string;
  /** What needs a person, one short line each, as the MCP result lists them. */
  asks: string[];
  explanation: string;
  /**
   * The discount the customer asked for as basis points: their percent, or the smallest flat discount
   * the engine needs to reach their target total, capped at the negotiated limit. Null when the request
   * asks for no discount (an approval or legal ask only) or the order cannot be repriced here.
   */
  suggestedBps: number | null;
  createdAt: number;
  applied?: { bps: number; at: number };
}

export function newHandoffId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Buffer.from(bytes).toString("base64url");
}

/** The discount a request asks for on this order, in basis points, decided by code (see Handoff). */
export function suggestedDiscountBps(ask: DiscountAsk, order: Order): number | null {
  if (ask.kind === "percent")
    return Math.min(Math.round(ask.percent * 100), MAX_MANUAL_DISCOUNT_BPS);
  if (ask.kind === "target_total") {
    if (ask.targetTotal.currency !== order.currency) return null;
    const r = impliedDiscountBps(order, ask.targetTotal.amountMinor);
    if (r.kind === "discount" || r.kind === "met") return r.bps;
    if (r.kind === "beyond_limit") return r.limitBps;
  }
  return null;
}

export async function createHandoff(
  store: Store,
  h: Omit<Handoff, "v" | "createdAt">,
  now = Date.now(),
): Promise<{ id: string; expiresInSeconds: number }> {
  const id = newHandoffId();
  const rec: Handoff = { v: 1, createdAt: now, ...h };
  await store.set(key(id), JSON.stringify(rec), HANDOFF_TTL_SECONDS);
  return { id, expiresInSeconds: HANDOFF_TTL_SECONDS };
}

export async function readHandoff(store: Store, id: string): Promise<Handoff | null> {
  if (!HANDOFF_ID_RE.test(id)) return null;
  const raw = await store.get(key(id));
  if (!raw) return null;
  try {
    const h = JSON.parse(raw) as Handoff;
    return h.v === 1 && typeof h.sid === "string" && typeof h.orderId === "string" ? h : null;
  } catch {
    return null;
  }
}

/** Records the discount a person applied. Keeps the link's original expiry. */
export async function markApplied(
  store: Store,
  id: string,
  h: Handoff,
  bps: number,
  now = Date.now(),
): Promise<void> {
  const left = Math.ceil((h.createdAt + HANDOFF_TTL_SECONDS * 1000 - now) / 1000);
  if (left <= 0) return;
  await store.set(key(id), JSON.stringify({ ...h, applied: { bps, at: now } }), left);
}

export const expiresAt = (h: Handoff) =>
  new Date(h.createdAt + HANDOFF_TTL_SECONDS * 1000).toISOString();
