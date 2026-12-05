import "server-only";
import { ApiError } from "@/lib/api/errors";
import type { HandlerCtx } from "@/lib/api/endpoint";
import {
  TRACKED,
  appendHistory,
  diffRecord,
  type FieldChange,
  type TrackedKind,
} from "@/lib/history";
import { SESSION_TTL_SECONDS } from "@/lib/session/sign";
import { isOwnedKind, seedOwner } from "@/lib/access/model";

/** Hard cap on records per session, across all kinds (storage and abuse control). */
export const MAX_RECORDS_PER_SESSION = 200;
export const KINDS = [
  "account",
  "order",
  "contract",
  "contractver",
  "asset",
  "amendment",
  "task",
  "note",
  "obligation",
  "flow",
  "objdef",
  "objrec",
  "navcfg",
  "report",
  "dashboard",
  "access",
  "permset",
] as const;
export type Kind = (typeof KINDS)[number];

const key = (sid: string, kind: Kind) => `s:${sid}:${kind}`;

export function newId(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let s = "";
  for (const b of bytes) s += (b % 36).toString(36);
  return `${prefix}_${s}`;
}

/**
 * A stable id for a record that is defined by other records (an asset is one line of one contract),
 * so writing it twice, by a retry or a repeated request, replaces it instead of adding a copy.
 * FNV-1a over the seed, in the same alphabet and length as `newId`.
 */
export function derivedId(prefix: string, seed: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < seed.length; i++) {
    const c = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x811c9dc5) >>> 0;
  }
  let s = "";
  for (let i = 0; i < 8; i++) {
    const n = i < 4 ? h1 >>> (i * 8) : h2 >>> ((i - 4) * 8);
    s += ((n & 0xff) % 36).toString(36);
  }
  return `${prefix}_${s}`;
}

/**
 * Soft deletion: a record in the recycle bin carries `deletedAt` (and `deletedVia`, the id of the record
 * whose deletion took it along). Normal reads treat such a record as absent, so every endpoint and the
 * assistant return "not found" for it without further checks. Only the bin endpoints read it back.
 */
export interface SoftDeletable {
  deletedAt?: string;
  /** Set when removed together with a parent (an order's contracts, an account's orders). */
  deletedVia?: string;
}

export async function getRecordAny<T>(ctx: HandlerCtx, kind: Kind, id: string): Promise<T | null> {
  const raw = await ctx.store.hget(key(ctx.sid, kind), id);
  return raw ? (JSON.parse(raw) as T) : null;
}

export async function getRecord<T>(ctx: HandlerCtx, kind: Kind, id: string): Promise<T | null> {
  const rec = await getRecordAny<T & SoftDeletable>(ctx, kind, id);
  return rec && !rec.deletedAt ? rec : null;
}

export async function listRecords<T extends { createdAt: string }>(
  ctx: HandlerCtx,
  kind: Kind,
  scope: "live" | "deleted" = "live",
): Promise<T[]> {
  const all = await ctx.store.hgetall(key(ctx.sid, kind));
  return Object.values(all)
    .map((v) => JSON.parse(v) as T & SoftDeletable)
    .filter((r) => (scope === "live" ? !r.deletedAt : Boolean(r.deletedAt)))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

async function totalRecords(ctx: HandlerCtx): Promise<number> {
  const counts = await Promise.all(KINDS.map((k) => ctx.store.hlen(key(ctx.sid, k))));
  return counts.reduce((a, b) => a + b, 0);
}

const limitReached = (message?: string) =>
  new ApiError(
    409,
    "limit_reached",
    message ?? "This demo session has reached its record limit. Use Reset to blank to start over.",
  );

/**
 * Refuses up front when `n` new records would not fit under the session cap, so an operation that
 * writes several records (signing, applying an amendment) never stops halfway.
 */
export async function assertRoomFor(ctx: HandlerCtx, n: number, what: string): Promise<void> {
  if (n <= 0) return;
  const left = MAX_RECORDS_PER_SESSION - (await totalRecords(ctx));
  if (n > left)
    throw limitReached(
      `${what} needs ${n} new record${n === 1 ? "" : "s"}, but this demo session has room for ${Math.max(0, left)} more. Remove some lines, or use Reset to blank to start over.`,
    );
}

/** New records get an owner: the person running the session, or a spread of owners while seeding. */
function stampOwner<T extends { id: string }>(ctx: HandlerCtx, kind: Kind, rec: T): void {
  if (!isOwnedKind(kind)) return;
  const r = rec as { ownerId?: string };
  if (r.ownerId) return;
  const owner = ctx.seed ? seedOwner(rec.id) : ctx.userId;
  if (owner) r.ownerId = owner;
}

/**
 * Insert several new records of one kind in a single write: all of them land or none do.
 * Checks the session cap for the whole batch first.
 */
export async function insertRecords<T extends { id: string }>(
  ctx: HandlerCtx,
  kind: Kind,
  recs: T[],
  what: string,
): Promise<void> {
  if (recs.length === 0) return;
  await assertRoomFor(ctx, recs.length, what);
  for (const rec of recs) stampOwner(ctx, kind, rec);
  const k = key(ctx.sid, kind);
  await ctx.store.hset(k, Object.fromEntries(recs.map((r) => [r.id, JSON.stringify(r)])));
  await ctx.store.expire(k, SESSION_TTL_SECONDS);
  await ctx.store.expire(`s:${ctx.sid}:meta`, SESSION_TTL_SECONDS);
}

/** Insert or replace a record. New records count against the per-session cap. Refreshes the sliding TTL. */
export async function putRecord<T extends { id: string }>(
  ctx: HandlerCtx,
  kind: Kind,
  rec: T,
  isNew: boolean,
): Promise<void> {
  if (isNew && (await totalRecords(ctx)) >= MAX_RECORDS_PER_SESSION) throw limitReached();
  if (isNew) stampOwner(ctx, kind, rec);
  if (!isNew && TRACKED.includes(kind)) {
    // Field history: compare with what is stored and append what changed. Done here so every
    // writer (UI, API, assistant) is covered the same way.
    const before = await getRecordAny<{ history?: FieldChange[] }>(ctx, kind, rec.id);
    if (before) {
      const changes = diffRecord(
        kind as TrackedKind,
        before,
        rec,
        ctx.actor ?? (ctx.source === "chatbot" ? "Assistant" : "You"),
        new Date().toISOString(),
      );
      (rec as { history?: FieldChange[] }).history = changes.length
        ? appendHistory(before.history, changes)
        : before.history;
    }
  }
  const k = key(ctx.sid, kind);
  await ctx.store.hset(k, { [rec.id]: JSON.stringify(rec) });
  await ctx.store.expire(k, SESSION_TTL_SECONDS);
  await ctx.store.expire(`s:${ctx.sid}:meta`, SESSION_TTL_SECONDS);
}

export async function deleteRecord(ctx: HandlerCtx, kind: Kind, id: string): Promise<void> {
  await ctx.store.hdel(key(ctx.sid, kind), id);
}

/** ISO date (UTC) of "today", used as the pricing asOf at the API boundary. */
export const todayIso = (): string => new Date().toISOString().slice(0, 10);
