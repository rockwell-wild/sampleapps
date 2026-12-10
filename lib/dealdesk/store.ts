import "server-only";
import type { Store } from "@/lib/store";
import { SESSION_TTL_SECONDS } from "@/lib/session/sign";
import { newId } from "@/lib/data/records";
import { INJECTION_SIGNALS, type InjectionSignal } from "./injection";
import { dealRequestSchema, type DealRequest, type DroppedField } from "./request";

/**
 * Deal requests are kept on the server, by reference. The browser and the chat model only ever name one
 * by id and version; the request itself (and nothing of the raw email) stays here. A reference to an
 * older version, or to an expired request, is refused rather than silently upgraded.
 */

export const REQUEST_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_REQUESTS = 10;
const key = (sid: string) => `s:${sid}:dealreq`;

export interface StoredRequest {
  id: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
  request: DealRequest;
  /** Fields the evidence check removed at extraction, kept for the review card. */
  dropped: DroppedField[];
  /** "extracted" until the visitor edits it; "agent" when an MCP client sent it already structured. */
  source: "extracted" | "edited" | "agent";
  /** Instruction-like text found in the pasted email (names only, never the text). Shown in the run viewer. */
  signals?: InjectionSignal[];
}

export type RequestLookup =
  | { ok: true; rec: StoredRequest }
  | { ok: false; code: "not_found" | "expired" | "stale"; message: string; latest?: number };

const parse = (raw: string | null): StoredRequest | null => {
  if (!raw) return null;
  try {
    const r = JSON.parse(raw) as StoredRequest;
    // Stored by this module, but re-checked on the way out: anything that does not parse is not a request.
    return dealRequestSchema.safeParse(r.request).success ? r : null;
  } catch {
    return null;
  }
};

export async function saveRequest(
  store: Store,
  sid: string,
  request: DealRequest,
  dropped: DroppedField[],
  opts: { signals?: InjectionSignal[]; now?: Date; source?: "extracted" | "agent" } = {},
): Promise<StoredRequest> {
  const now = opts.now ?? new Date();
  const all = await store.hgetall(key(sid));
  const recs = Object.values(all)
    .map(parse)
    .filter((r): r is StoredRequest => r !== null)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const stale = recs
    .filter((r) => new Date(r.expiresAt) <= now)
    .concat(recs.slice(0, Math.max(0, recs.length - (MAX_REQUESTS - 1))));
  if (stale.length) await store.hdel(key(sid), ...new Set(stale.map((r) => r.id)));
  const rec: StoredRequest = {
    id: newId("dr"),
    version: 1,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + REQUEST_TTL_MS).toISOString(),
    request: dealRequestSchema.parse(request),
    dropped,
    source: opts.source ?? "extracted",
    signals: (opts.signals ?? []).filter((x) => INJECTION_SIGNALS.includes(x)),
  };
  await store.hset(key(sid), { [rec.id]: JSON.stringify(rec) });
  await store.expire(key(sid), SESSION_TTL_SECONDS);
  return rec;
}

/** The request, at a given version when one is named. */
export async function getRequest(
  store: Store,
  sid: string,
  id: string,
  version?: number,
  now: Date = new Date(),
): Promise<RequestLookup> {
  const rec = parse(await store.hget(key(sid), id));
  if (!rec) return { ok: false, code: "not_found", message: "No deal request with that id." };
  if (new Date(rec.expiresAt) <= now)
    return {
      ok: false,
      code: "expired",
      message: "That deal request has expired. Paste the email again.",
    };
  if (version !== undefined && version !== rec.version)
    return {
      ok: false,
      code: "stale",
      message: `That is version ${version} of the request; it has since been edited (now version ${rec.version}). Use the latest version.`,
      latest: rec.version,
    };
  return { ok: true, rec };
}

/**
 * Replaces the request with an edited one as a new version. Compare-and-set on the stored value, so two
 * edits of the same version cannot both win.
 */
export async function reviseRequest(
  store: Store,
  sid: string,
  id: string,
  version: number,
  request: DealRequest,
  now: Date = new Date(),
): Promise<RequestLookup> {
  const raw = await store.hget(key(sid), id);
  const cur = await getRequest(store, sid, id, version, now);
  if (!cur.ok || !raw) return cur;
  const next: StoredRequest = {
    ...cur.rec,
    version: cur.rec.version + 1,
    updatedAt: now.toISOString(),
    request: dealRequestSchema.parse(request),
    source: "edited",
  };
  const written = await store.hsetIfEquals(key(sid), id, raw, JSON.stringify(next));
  if (!written)
    return {
      ok: false,
      code: "stale",
      message: "The request changed while you were editing. Reload it and try again.",
    };
  return { ok: true, rec: next };
}
