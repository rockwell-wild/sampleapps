import "server-only";
import { ApiError } from "@/lib/api/errors";
import type { Store } from "@/lib/store";

/** Long enough for any one request; a crashed request's lock frees itself after this. */
export const LOCK_TTL_SECONDS = 30;

/**
 * Runs `fn` while holding a per-workspace lock named `name`, so two requests (two tabs, two devices
 * on a shared workspace, a click and an assistant confirm, a client retry) cannot both pass the same
 * check before either writes. A second caller is refused with `409 in_progress` instead of waiting.
 *
 * Every guard that reads, checks and then writes runs its read and check inside the lock.
 * Names in use: `order:<id>` (contract generation and every signature that changes the order's
 * asset ledger), `contract:<id>` (amendments and renewals started from a contract), `action:<id>`
 * (an assistant confirmation).
 */
export async function withLock<T>(
  ctx: { sid: string; store: Store },
  name: string,
  fn: () => Promise<T>,
): Promise<T> {
  const key = `s:${ctx.sid}:lock:${name}`;
  const token = crypto.randomUUID();
  if (!(await ctx.store.setNx(key, token, LOCK_TTL_SECONDS)))
    throw new ApiError(
      409,
      "in_progress",
      "Another request is already changing this. Wait a moment, then reload and try again.",
    );
  try {
    return await fn();
  } finally {
    await ctx.store.delIfEquals(key, token);
  }
}
