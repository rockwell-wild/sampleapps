import "server-only";
import type { Store } from "@/lib/store";
import { CHAT, dailyBudget } from "./config";

/**
 * Hard daily token budget, global and per IP. Tokens are RESERVED atomically before a turn
 * (INCRBY then roll back if over), and SETTLED with real usage afterwards. If the store is
 * unavailable the caller must refuse the request (fail closed).
 */

export const utcDay = (now: Date = new Date()): string => now.toISOString().slice(0, 10);
const TTL = 60 * 60 * 36;

const gKey = (day: string) => `chat:tok:g:${day}`;
const iKey = (day: string, ip: string) => `chat:tok:ip:${day}:${ip}`;

export type Reservation =
  | { ok: true; reserved: number; settle: (actualTokens: number) => Promise<void> }
  | { ok: false; reason: "global" | "ip" };

export async function reserve(
  store: Store,
  ip: string,
  tokens: number = CHAT.turnReserve,
  now: Date = new Date(),
): Promise<Reservation> {
  const day = utcDay(now);
  const g = gKey(day);
  const i = iKey(day, ip);
  const total = await store.incrBy(g, tokens, TTL);
  if (total > dailyBudget()) {
    await store.incrBy(g, -tokens, TTL);
    return { ok: false, reason: "global" };
  }
  const mine = await store.incrBy(i, tokens, TTL);
  if (mine > CHAT.ipDailyTokens) {
    await store.incrBy(i, -tokens, TTL);
    await store.incrBy(g, -tokens, TTL);
    return { ok: false, reason: "ip" };
  }
  let settled = false;
  return {
    ok: true,
    reserved: tokens,
    async settle(actual) {
      if (settled) return;
      settled = true;
      const delta = Math.max(0, Math.floor(actual)) - tokens;
      if (delta === 0) return;
      await store.incrBy(g, delta, TTL);
      await store.incrBy(i, delta, TTL);
    },
  };
}

export interface BudgetState {
  used: number;
  budget: number;
  state: "ok" | "low" | "exhausted";
}

/** ok below 80%, low from 80%, exhausted when a further turn cannot be reserved. */
export async function budgetState(store: Store, now: Date = new Date()): Promise<BudgetState> {
  const budget = dailyBudget();
  const used = Number((await store.get(gKey(utcDay(now)))) ?? 0);
  const state =
    used + CHAT.turnReserve > budget ? "exhausted" : used >= budget * 0.8 ? "low" : "ok";
  return { used, budget, state };
}
