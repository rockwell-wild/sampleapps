import "server-only";
import type { HandlerCtx } from "@/lib/api/endpoint";
import { SESSION_TTL_SECONDS } from "@/lib/session/sign";
import type { Kind } from "./records";

/**
 * A numbering sequence: the records that carry its numbers, and how to read the number back from one.
 * `ORD-0007` is number 7 of the `order` sequence.
 */
export interface Sequence {
  /** Part of the counter's key. One counter per name, per session. */
  name: string;
  /** The record kind whose numbers the counter continues from when it is first used. */
  kind: Kind;
  /** Reads the number from a record's `number` field; no match means the record is not in this sequence. */
  pattern: RegExp;
  /** Formats a number for a record. */
  format: (n: number) => string;
}

const pad4 = (n: number) => String(n).padStart(4, "0");

export const SEQ = {
  order: { name: "order", kind: "order", pattern: /^ORD-(\d+)$/, format: (n) => `ORD-${pad4(n)}` },
  contract: {
    name: "contract",
    kind: "contract",
    pattern: /^CTR-(\d+)$/,
    format: (n) => `CTR-${pad4(n)}`,
  },
  amendment: {
    name: "amendment",
    kind: "amendment",
    pattern: /^AMD-(\d+)$/,
    format: (n) => `AMD-${pad4(n)}`,
  },
  asset: { name: "asset", kind: "asset", pattern: /^AST-(\d+)$/, format: (n) => `AST-${pad4(n)}` },
  obligation: {
    name: "obligation",
    kind: "obligation",
    pattern: /^OBL-(\d+)$/,
    format: (n) => `OBL-${pad4(n)}`,
  },
} as const satisfies Record<string, Sequence>;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Amendment contracts of one signed contract: `CTR-0003-A1`, `CTR-0003-A2`. */
export function amendmentContractSeq(parent: { id: string; number: string }): Sequence {
  return {
    name: `amdctr:${parent.id}`,
    kind: "contract",
    pattern: new RegExp(`^${escape(parent.number)}-A(\\d+)$`),
    format: (n) => `${parent.number}-A${n}`,
  };
}

const counterKey = (sid: string, name: string) => `s:${sid}:seq:${name}`;

/** The highest number of the sequence on any record of its kind, the recycle bin included. */
async function highestInUse(ctx: HandlerCtx, seq: Sequence): Promise<number> {
  const all = await ctx.store.hgetall(`s:${ctx.sid}:${seq.kind}`);
  let max = 0;
  for (const raw of Object.values(all)) {
    const m = seq.pattern.exec((JSON.parse(raw) as { number?: unknown }).number as string);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max;
}

/**
 * Reserve `count` consecutive numbers and return the first. The counter only goes up, so a number is
 * never handed out twice, even after its record is deleted. Two requests at once get different numbers
 * (Redis `INCRBY`).
 *
 * The counter starts from the highest number already in use, so data written before it existed (the
 * example data, older sessions) keeps counting on. It lives as long as the session's records and is
 * refreshed on each use; "Reset" deletes it with the rest of the session.
 */
export async function reserveNumbers(ctx: HandlerCtx, seq: Sequence, count = 1): Promise<number> {
  const key = counterKey(ctx.sid, seq.name);
  if ((await ctx.store.get(key)) === null) {
    // If another request starts the counter first, this does nothing and both count on from it.
    await ctx.store.setNx(key, String(await highestInUse(ctx, seq)), SESSION_TTL_SECONDS);
  }
  const last = await ctx.store.incrBy(key, count, SESSION_TTL_SECONDS);
  await ctx.store.expire(key, SESSION_TTL_SECONDS);
  return last - count + 1;
}

/** The next number of the sequence, formatted for a record (`ORD-0008`). */
export async function nextNumber(ctx: HandlerCtx, seq: Sequence): Promise<string> {
  return seq.format(await reserveNumbers(ctx, seq));
}
