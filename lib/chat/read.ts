import "server-only";
import { authorize } from "@/lib/access/enforce";
import { ApiError } from "@/lib/api/errors";
import { getRecord } from "@/lib/data/records";
import { hctx, type RunCtx } from "./run";

/**
 * The assistant's only way to read a record or check a permission outside a handler call. Each read goes
 * through the same rule as the matching GET endpoint, so a profile that cannot open an order in the app
 * cannot read it through the assistant either. `tests/unit/chat-tools-authz.test.ts` fails if
 * a file in `lib/chat/tools/` reads the store directly.
 */
const READ_ENDPOINT = {
  account: "accounts.get",
  order: "orders.get",
  contract: "contracts.get",
} as const;

export type ReadKind = keyof typeof READ_ENDPOINT;

const ctxFor = (rc: RunCtx, id: string) => ({ ...hctx(rc, { id }), source: "chatbot" as const });

/** Reads one record as the acting profile. Throws the endpoint's 403 when the profile may not read it. */
export async function readAs<T>(rc: RunCtx, kind: ReadKind, id: string): Promise<T | null> {
  const ctx = ctxFor(rc, id);
  await authorize(ctx, READ_ENDPOINT[kind]);
  return getRecord<T>(ctx, kind, id);
}

/**
 * Checks, before a confirmation card is shown, that the acting profile could run `endpointName` on record
 * `id` (permission and ownership), so the visitor is never asked to confirm something that would fail.
 * Returns the refusal, or null when allowed. The handler checks again when the action runs.
 */
export async function refusalFor(
  rc: RunCtx,
  endpointName: string,
  id: string,
): Promise<ApiError | null> {
  try {
    await authorize(ctxFor(rc, id), endpointName);
    return null;
  } catch (e) {
    if (e instanceof ApiError) return e;
    throw e;
  }
}

/** Throws the refusal for `endpointName` on `id`, if any. */
export async function needAs(rc: RunCtx, endpointName: string, id: string): Promise<void> {
  await authorize(ctxFor(rc, id), endpointName);
}
