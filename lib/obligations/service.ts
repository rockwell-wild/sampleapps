import "server-only";
import { ApiError } from "@/lib/api/errors";
import type { HandlerCtx } from "@/lib/api/endpoint";
import { getRecord, listRecords, newId, putRecord, todayIso, type Kind } from "@/lib/data/records";
import {
  MAX_OBLIGATIONS,
  dueInfo,
  isClosed,
  type LinkKind,
  type Obligation,
  type ObligationItem,
  type ObligationLink,
} from "@/lib/obligations/types";
import { SEQ, nextNumber } from "@/lib/data/sequence";

const now = () => new Date().toISOString();

export const LINK_HREF: Record<LinkKind, (id: string) => string> = {
  account: (id) => `/quote-to-cash/accounts/${id}`,
  order: (id) => `/quote-to-cash/orders/${id}`,
  contract: (id) => `/quote-to-cash/contracts/${id}`,
  asset: (id) => `/quote-to-cash/assets/${id}`,
  amendment: (id) => `/quote-to-cash/amendments/${id}`,
};

/** Label and URL of a linked record, or null when it is gone (deleted or never there). */
export async function linkView(ctx: HandlerCtx, link: ObligationLink | null) {
  if (!link) return null;
  const rec = await getRecord<{ number?: string; name?: string }>(ctx, link.kind as Kind, link.id);
  if (!rec) return null;
  return { ...link, label: rec.number ?? rec.name ?? link.id, href: LINK_HREF[link.kind](link.id) };
}

export async function obligationView(
  ctx: HandlerCtx,
  o: Obligation,
  today = todayIso(),
): Promise<ObligationItem> {
  const { link, ...rest } = o;
  return { ...rest, ...dueInfo(o, today), link: await linkView(ctx, link) };
}

/**
 * The fields a caller actually set. The assistant's tools pass every option they leave out as
 * undefined, and spreading that would store an obligation with no type or owner, or wipe the owner
 * and due date of one whose status changed.
 */
function given<T extends object>(fields: T): T {
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) as T;
}

/** Writes a new obligation. No flows run here: use the engine's wrapper to route it. */
export async function createObligation(
  ctx: HandlerCtx,
  input: Partial<Obligation> & Pick<Obligation, "title">,
): Promise<Obligation> {
  const existing = await listRecords<Obligation>(ctx, "obligation");
  if (existing.length >= MAX_OBLIGATIONS)
    throw new ApiError(
      409,
      "limit_reached",
      `At most ${MAX_OBLIGATIONS} obligations per demo session`,
    );
  const t = now();
  const ob: Obligation = {
    id: newId("obl"),
    number: await nextNumber(ctx, SEQ.obligation),
    description: "",
    type: "other",
    status: "open",
    priority: "normal",
    owner: "Account manager",
    dueDate: null,
    link: null,
    source: "manual",
    completionNote: "",
    createdAt: t,
    updatedAt: t,
    completedAt: null,
    ...given(input),
  };
  await putRecord(ctx, "obligation", ob, true);
  return ob;
}

export type ObligationPatch = Partial<
  Pick<
    Obligation,
    | "title"
    | "description"
    | "type"
    | "status"
    | "priority"
    | "owner"
    | "dueDate"
    | "completionNote"
  >
>;

/** Applies a change and keeps completedAt in step with the status. Does not run flows. */
export async function patchObligationRecord(
  ctx: HandlerCtx,
  ob: Obligation,
  patch: ObligationPatch,
): Promise<Obligation> {
  const t = now();
  const status = patch.status ?? ob.status;
  const next: Obligation = {
    ...ob,
    ...given(patch),
    completedAt: isClosed(status) ? (isClosed(ob.status) ? ob.completedAt : t) : null,
    updatedAt: t,
  };
  await putRecord(ctx, "obligation", next, false);
  return next;
}
