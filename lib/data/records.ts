import "server-only";
import { z } from "zod";
import { ApiError, conflict } from "@/lib/api/errors";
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
/**
 * Hard cap on what a session stores, across all kinds, in bytes of JSON. The example data is about
 * 600 KB. It keeps the largest response (the export, a list page) under the platform's response limit.
 */
export const MAX_BYTES_PER_SESSION = 4 * 1024 * 1024;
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

const readKey = (kind: Kind, id: string) => `${kind}:${id}`;

export async function getRecordAny<T>(ctx: HandlerCtx, kind: Kind, id: string): Promise<T | null> {
  const raw = await ctx.store.hget(key(ctx.sid, kind), id);
  if (raw) ctx.reads?.set(readKey(kind, id), raw);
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
  return Object.entries(all)
    .map(([id, v]) => {
      ctx.reads?.set(readKey(kind, id), v);
      return JSON.parse(v) as T & SoftDeletable;
    })
    .filter((r) => (scope === "live" ? !r.deletedAt : Boolean(r.deletedAt)))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

const bytesKey = (sid: string) => `s:${sid}:bytes`;
const size = (v: string | null | undefined) => (v ? new TextEncoder().encode(v).byteLength : 0);

/**
 * A running total of the bytes this session stores, kept next to its records and changed by every
 * write and delete here. Started from the stored records the first time it is needed, so a session
 * that predates it is counted from what it holds.
 */
async function ensureByteCounter(ctx: HandlerCtx): Promise<void> {
  const k = bytesKey(ctx.sid);
  if ((await ctx.store.get(k)) !== null) return;
  const all = await Promise.all(KINDS.map((kind) => ctx.store.hgetall(key(ctx.sid, kind))));
  const total = all.reduce((t, h) => t + Object.values(h).reduce((a, v) => a + size(v), 0), 0);
  await ctx.store.setNx(k, String(total), SESSION_TTL_SECONDS);
}

/**
 * Count `delta` bytes before a write. Refused, and counted back, when growth would take the session
 * past the cap. Returns the undo for a write that then fails.
 */
async function reserveBytes(ctx: HandlerCtx, delta: number): Promise<() => Promise<void>> {
  if (delta === 0) return async () => {};
  await ensureByteCounter(ctx);
  const k = bytesKey(ctx.sid);
  const total = await ctx.store.incrBy(k, delta, SESSION_TTL_SECONDS);
  if (delta > 0 && total > MAX_BYTES_PER_SESSION) {
    await ctx.store.incrBy(k, -delta, SESSION_TTL_SECONDS);
    throw new ApiError(
      409,
      "limit_reached",
      "This demo session has reached its storage limit (4 MB). Delete some records, or use Reset to blank to start over.",
    );
  }
  return async () => {
    await ctx.store.incrBy(k, -delta, SESSION_TTL_SECONDS);
  };
}

/** Keep the counter alive as long as the records it counts. */
const touchBytes = (ctx: HandlerCtx) => ctx.store.expire(bytesKey(ctx.sid), SESSION_TTL_SECONDS);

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

/**
 * The cap is checked before a create and again after it, because two creates that both read 199 can
 * both pass the first check. If the session is over the cap once the write has landed, the records
 * this call added are taken back out and the call is refused, so the cap holds under concurrency.
 * Ids that already held a record before the write (a derived id written again) are left in place.
 */
async function undoIfOverCap(ctx: HandlerCtx, k: string, added: string[]): Promise<void> {
  if (added.length === 0 || (await totalRecords(ctx)) <= MAX_RECORDS_PER_SESSION) return;
  await ctx.store.hdel(k, ...added);
  throw limitReached();
}

/** New records get an owner: the person running the session, or a spread of owners while seeding. */
function stampOwner<T extends { id: string }>(ctx: HandlerCtx, kind: Kind, rec: T): void {
  if (!isOwnedKind(kind)) return;
  const r = rec as { ownerId?: string };
  if (r.ownerId) return;
  let owner = ctx.userId;
  if (ctx.seed) {
    const turns = (ctx.seedTurns ??= {});
    const n = turns[kind] ?? 0;
    turns[kind] = n + 1;
    owner = seedOwner(n);
  }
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
  for (const rec of recs) {
    stampOwner(ctx, kind, rec);
    (rec as { rev?: number }).rev ??= 1;
  }
  const k = key(ctx.sid, kind);
  const prior = await Promise.all(recs.map((r) => ctx.store.hget(k, r.id)));
  const added = recs.filter((_, i) => prior[i] === null).map((r) => r.id);
  const values = recs.map((r) => JSON.stringify(r));
  const release = await reserveBytes(
    ctx,
    values.reduce((t, v, i) => t + size(v) - size(prior[i]), 0),
  );
  try {
    await ctx.store.hset(k, Object.fromEntries(recs.map((r, i) => [r.id, values[i]!])));
    await undoIfOverCap(ctx, k, added);
  } catch (e) {
    await release();
    throw e;
  }
  await ctx.store.expire(k, SESSION_TTL_SECONDS);
  await ctx.store.expire(`s:${ctx.sid}:meta`, SESSION_TTL_SECONDS);
  await touchBytes(ctx);
}

/**
 * Optimistic concurrency. Kinds whose handlers number their own versions (`rev` is part of their
 * contract with the UI) keep the rev they set; every other kind gets `rev` bumped on each update.
 */
const OWN_REV: ReadonlySet<Kind> = new Set(["account", "order", "contract", "amendment"]);

/**
 * Optional `rev` in a PATCH or PUT body: the version the client last saw. A record stored before
 * versions were kept on every kind has none, and counts as rev 1, the version it was created at.
 */
export const revField = z.number().int().nonnegative().optional();

const NOUN: Partial<Record<Kind, string>> = {
  objdef: "object",
  objrec: "record",
  permset: "permission set",
  navcfg: "navigation",
};
const changedElsewhere = (kind: Kind) =>
  conflict(`This ${NOUN[kind] ?? kind} was changed elsewhere. Reload and try again.`);

/**
 * A request that carried `rev`: refuse now if the record has moved on, and have the write to it
 * check again atomically, so two saves from the same version cannot both succeed.
 */
export function expectRev(
  ctx: HandlerCtx,
  kind: Kind,
  current: { id: string; rev?: number },
  rev: number | undefined,
): void {
  if (rev === undefined) return;
  if ((current.rev ?? 1) !== rev) throw changedElsewhere(kind);
  ctx.expect = { kind, id: current.id, rev, checked: false };
}

/**
 * Insert or replace a record. New records count against the per-session cap. Refreshes the sliding TTL.
 *
 * An update is a compare-and-set against the value this request read (or, if it read none, the value
 * stored now): if another request wrote the record in between, this one is refused with 409 instead
 * of silently overwriting that change.
 */
export async function putRecord<T extends { id: string }>(
  ctx: HandlerCtx,
  kind: Kind,
  rec: T,
  isNew: boolean,
): Promise<void> {
  if (isNew && (await totalRecords(ctx)) >= MAX_RECORDS_PER_SESSION) throw limitReached();
  if (isNew) stampOwner(ctx, kind, rec);
  const k = key(ctx.sid, kind);
  const r = rec as T & { rev?: number; history?: FieldChange[] };
  let raw: string | null = null;
  if (!isNew) {
    raw = ctx.reads?.get(readKey(kind, rec.id)) ?? (await ctx.store.hget(k, rec.id));
    const before = raw ? (JSON.parse(raw) as { rev?: number; history?: FieldChange[] }) : null;
    const exp = ctx.expect;
    if (exp && !exp.checked && exp.kind === kind && exp.id === rec.id) {
      exp.checked = true;
      if ((before?.rev ?? 1) !== exp.rev) throw changedElsewhere(kind);
    }
    if (before && !OWN_REV.has(kind)) r.rev = (before.rev ?? 1) + 1;
    if (before && TRACKED.includes(kind)) {
      // Field history: compare with what is stored and append what changed. Done here so every
      // writer (UI, API, assistant) is covered the same way.
      const changes = diffRecord(
        kind as TrackedKind,
        before,
        rec,
        ctx.actor ?? (ctx.source === "chatbot" ? "Assistant" : "You"),
        new Date().toISOString(),
      );
      r.history = changes.length ? appendHistory(before.history, changes) : before.history;
    }
  } else if (r.rev === undefined) {
    r.rev = 1;
  }
  const value = JSON.stringify(rec);
  const prior = isNew ? await ctx.store.hget(k, rec.id) : raw;
  const release = await reserveBytes(ctx, size(value) - size(prior));
  try {
    if (isNew) {
      await ctx.store.hset(k, { [rec.id]: value });
      await undoIfOverCap(ctx, k, prior === null ? [rec.id] : []);
    } else if (raw === null) {
      await ctx.store.hset(k, { [rec.id]: value });
    } else if (!(await ctx.store.hsetIfEquals(k, rec.id, raw, value))) {
      // Refused by the store. Compare as this client reads values back: a record that is unchanged
      // here was not written by anyone else, so the write goes ahead.
      if ((await ctx.store.hget(k, rec.id)) !== raw) throw changedElsewhere(kind);
      await ctx.store.hset(k, { [rec.id]: value });
    }
  } catch (e) {
    await release();
    throw e;
  }
  ctx.reads?.set(readKey(kind, rec.id), value);
  await ctx.store.expire(k, SESSION_TTL_SECONDS);
  await ctx.store.expire(`s:${ctx.sid}:meta`, SESSION_TTL_SECONDS);
  await touchBytes(ctx);
}

export async function deleteRecord(ctx: HandlerCtx, kind: Kind, id: string): Promise<void> {
  const k = key(ctx.sid, kind);
  const prior = await ctx.store.hget(k, id);
  // Start the counter before the delete, so a counter started now does not miss what is removed.
  if (prior !== null) await ensureByteCounter(ctx);
  await ctx.store.hdel(k, id);
  ctx.reads?.delete(readKey(kind, id));
  if (prior !== null) await reserveBytes(ctx, -size(prior));
}

/** ISO date (UTC) of "today", used as the pricing asOf at the API boundary. */
export const todayIso = (): string => new Date().toISOString().slice(0, 10);
