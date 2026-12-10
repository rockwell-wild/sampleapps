import { z } from "zod";
import { ApiError } from "@/lib/api/errors";

/**
 * Cursor pagination for list endpoints. Records are listed oldest first by `createdAt`, then `id`, so
 * the order is total and a page boundary never skips or repeats a record, even when records are added
 * or deleted between pages. The cursor is opaque to clients: the position of the last record returned.
 */
export const PAGE_MAX = 100;
export const PAGE_DEFAULT = 100;

/** Query parameters every paginated list accepts. Query strings arrive as text, so `limit` is coerced. */
export const pageParams = {
  limit: z.coerce.number().int().min(1).max(PAGE_MAX).optional(),
  cursor: z
    .string()
    .max(200)
    .regex(/^[A-Za-z0-9_-]+$/, "Invalid cursor")
    .optional(),
};

export interface PageQuery {
  limit?: number;
  cursor?: string;
}

export interface Page<T> {
  data: T[];
  /** Pass as `cursor` to get the next page; null on the last page. */
  nextCursor: string | null;
}

const enc = (s: string) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(s)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const dec = (s: string): string | null => {
  try {
    const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
    return new TextDecoder("utf-8", { fatal: true }).decode(
      Uint8Array.from(bin, (c) => c.charCodeAt(0)),
    );
  } catch {
    return null;
  }
};

const SEP = "\u0000";

export function encodeCursor(r: { createdAt: string; id: string }): string {
  return enc(`${r.createdAt}${SEP}${r.id}`);
}

function decodeCursor(cursor: string): { createdAt: string; id: string } {
  const raw = dec(cursor);
  const parts = raw?.split(SEP);
  if (!parts || parts.length !== 2 || !parts[0] || !parts[1])
    throw new ApiError(422, "validation_failed", "Input validation failed", {
      formErrors: [],
      fieldErrors: { cursor: ["Invalid cursor"] },
    });
  return { createdAt: parts[0], id: parts[1] };
}

const byPosition = (a: { createdAt: string; id: string }, b: { createdAt: string; id: string }) =>
  a.createdAt < b.createdAt
    ? -1
    : a.createdAt > b.createdAt
      ? 1
      : a.id < b.id
        ? -1
        : a.id > b.id
          ? 1
          : 0;

/** One page of `rows` (any order in, oldest first out), after the cursor's position. */
export function paginate<T extends { createdAt: string; id: string }>(
  rows: readonly T[],
  q: PageQuery,
): Page<T> {
  const limit = q.limit ?? PAGE_DEFAULT;
  const sorted = [...rows].sort(byPosition);
  let start = 0;
  if (q.cursor) {
    const after = decodeCursor(q.cursor);
    start = sorted.findIndex((r) => byPosition(r, after) > 0);
    if (start < 0) start = sorted.length;
  }
  const data = sorted.slice(start, start + limit);
  const more = start + limit < sorted.length;
  return { data, nextCursor: more && data.length ? encodeCursor(data[data.length - 1]!) : null };
}
