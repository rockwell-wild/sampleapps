import "server-only";
import type { Store } from "@/lib/store";
import { SESSION_TTL_SECONDS } from "@/lib/session/sign";
import { CHAT } from "./config";
import type { ActionStatus, ChatCard, ChatUIMessage, PendingKind } from "./types";

/**
 * Conversation state lives on the server, keyed by the session. The browser sends only the new
 * message, so a visitor cannot forge assistant turns or tool results.
 */

const histKey = (sid: string) => `s:${sid}:chat`;

export async function loadHistory(store: Store, sid: string): Promise<ChatUIMessage[]> {
  const raw = await store.get(histKey(sid));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ChatUIMessage[]) : [];
  } catch {
    return [];
  }
}

/** Keeps the newest messages within the count and byte caps. */
export function trimHistory(messages: ChatUIMessage[]): ChatUIMessage[] {
  let out = messages.slice(-CHAT.storedMessages);
  while (out.length > 1 && JSON.stringify(out).length > CHAT.maxStoredBytes) out = out.slice(1);
  // never start with an assistant message: models expect a user turn first
  while (out.length && out[0]!.role !== "user") out = out.slice(1);
  return out;
}

export async function saveHistory(
  store: Store,
  sid: string,
  messages: ChatUIMessage[],
): Promise<void> {
  await store.set(histKey(sid), JSON.stringify(trimHistory(messages)), SESSION_TTL_SECONDS);
}

export async function clearHistory(store: Store, sid: string): Promise<void> {
  // Run traces belong to the conversation: clearing it clears them (see trace-store.ts for the key).
  await store.del(histKey(sid), pendKey(sid), `s:${sid}:chatruns`);
}

/* ------------------------------ pending actions ------------------------------- */

const pendKey = (sid: string) => `s:${sid}:chatpending`;

export interface PendingAction {
  id: string;
  kind: PendingKind;
  status: ActionStatus;
  summary: string;
  facts: string[];
  /** Arguments to run on confirm. Validated again by the real endpoint then. */
  args: Record<string, unknown>;
  /** Document hash the user was shown (sign only); must still match on confirm. */
  docHash?: string;
  /**
   * Who asked: the device and the person it ran as. Only they can confirm, so on a shared workspace a
   * colleague cannot confirm (and be recorded as having asked for) someone else's signature. Absent on
   * actions stored before this was kept.
   */
  did?: string;
  userId?: string;
  createdAt: string;
  expiresAt: string;
  card?: ChatCard;
  error?: { code: string; message: string };
}

export async function putPending(store: Store, sid: string, a: PendingAction): Promise<void> {
  const all = await listPending(store, sid);
  const open = all
    .filter((x) => x.status === "pending")
    .sort((p, q) => p.createdAt.localeCompare(q.createdAt));
  // keep the number of open actions small: cancel the oldest beyond the cap
  for (const old of open.slice(0, Math.max(0, open.length - (CHAT.maxPending - 1)))) {
    await store.hset(pendKey(sid), {
      [old.id]: JSON.stringify({ ...old, status: "cancelled" satisfies ActionStatus }),
    });
  }
  await store.hset(pendKey(sid), { [a.id]: JSON.stringify(a) });
  await store.expire(pendKey(sid), SESSION_TTL_SECONDS);
}

export async function getPending(
  store: Store,
  sid: string,
  id: string,
  now: Date = new Date(),
): Promise<PendingAction | null> {
  const raw = await store.hget(pendKey(sid), id);
  if (!raw) return null;
  const a = JSON.parse(raw) as PendingAction;
  if (a.status === "pending" && new Date(a.expiresAt) <= now) return { ...a, status: "expired" };
  return a;
}

export async function listPending(store: Store, sid: string): Promise<PendingAction[]> {
  const all = await store.hgetall(pendKey(sid));
  return Object.values(all).map((v) => JSON.parse(v) as PendingAction);
}

export async function updatePending(store: Store, sid: string, a: PendingAction): Promise<void> {
  await store.hset(pendKey(sid), { [a.id]: JSON.stringify(a) });
}
