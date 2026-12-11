import "server-only";
import type { Contract } from "@/lib/contracts/types";
import type { Order } from "@/lib/orders/types";
import { getRecord } from "@/lib/data/records";
import { hctx, type RunCtx } from "./run";
import { listPending, type PendingAction } from "./history";

/**
 * A pending confirmation locks its deal: the order and every contract generated from it (amendment
 * contracts included, they carry the parent's orderId). While the visitor has not decided, no assistant
 * tool may change anything in that deal, so the model cannot build on a price, a signature or an
 * amendment the visitor has not confirmed. This is a server guarantee; the prompt only asks for it.
 */

/** A record a state-changing tool is about to touch. */
export type LockTarget = { kind: "order" | "contract"; id: string };

const ctxOf = (rc: RunCtx) => ({ ...hctx(rc), source: "chatbot" as const });

/** The order a target belongs to (the deal key), or null when the record does not exist. */
export async function dealOf(rc: RunCtx, t: LockTarget): Promise<string | null> {
  if (t.kind === "order") return t.id;
  const c = await getRecord<Contract>(ctxOf(rc), "contract", t.id);
  return c?.orderId ?? null;
}

/** The deal a pending action belongs to, derived from its stored arguments. */
export async function dealOfAction(rc: RunCtx, a: PendingAction): Promise<string | null> {
  if (typeof a.args.orderId === "string") return dealOf(rc, { kind: "order", id: a.args.orderId });
  if (typeof a.args.contractId === "string")
    return dealOf(rc, { kind: "contract", id: a.args.contractId });
  return null;
}

const isOpen = (a: PendingAction, now: Date) =>
  a.status === "pending" && new Date(a.expiresAt) > now;

export interface Lock {
  action: PendingAction;
  /** The order number, for a message the visitor can read. */
  orderNumber: string;
}

/** The open pending action that locks this target's deal, if any. */
export async function findLock(
  rc: RunCtx,
  target: LockTarget,
  now: Date = new Date(),
): Promise<Lock | null> {
  const open = (await listPending(rc.store, rc.sid)).filter((a) => isOpen(a, now));
  if (!open.length) return null;
  const deal = await dealOf(rc, target);
  if (!deal) return null;
  for (const a of open) {
    if ((await dealOfAction(rc, a)) !== deal) continue;
    const order = await getRecord<Order>(ctxOf(rc), "order", deal);
    return { action: a, orderNumber: order?.number ?? deal };
  }
  return null;
}

/** Readable by the visitor (the tool card shows it) and by the model. */
export const lockMessage = (l: Lock) =>
  `A confirmation is waiting on ${l.orderNumber}: "${l.action.summary}". ` +
  "Nothing else can change this order or its contracts until it is confirmed or cancelled.";

type Input = Record<string, unknown>;
const order = (i: Input): LockTarget => ({ kind: "order", id: String(i.orderId) });
const contract = (i: Input): LockTarget => ({ kind: "contract", id: String(i.contractId) });

/**
 * Every assistant tool that can change an order or a contract, and how to find the record it touches.
 * `tests/unit/chat-pending-lock.test.ts` fails when a tool is in neither this table nor UNLOCKED_TOOLS,
 * so a new tool has to be classified before it ships.
 */
export const LOCKED_TOOLS: Record<string, (input: Input) => LockTarget | null> = {
  add_line_to_order: order,
  build_desk_setup: order,
  generate_contract: order,
  adjust_order_pricing: order,
  propose_target_discount: order,
  arrange_order_lines: order,
  suggest_contract_edit: contract,
  resolve_change: contract,
  send_for_signature: contract,
  sign_contract: contract,
  invite_reviewer: contract,
  amend_contract: contract,
  amend_lines: contract,
  change_owner: (i) =>
    i.kind === "order" || i.kind === "contract" ? { kind: i.kind, id: String(i.id) } : null,
};

/** Tools that only read, or change nothing inside an order or its contracts. */
export const UNLOCKED_TOOLS = [
  "create_account",
  "update_account",
  "create_order",
  // Creates a new account and order; it never touches an existing order or contract. The discount card it
  // may add is a pending action on that new order, so the lock then holds the order like any other card.
  "build_quote_from_request",
  "explain_line_price",
  "search_catalog",
  "configure_product",
  "price_line",
  "check_deal_health",
  "list_contract_terms",
  "list_tasks",
  "create_task",
  "list_obligations",
  "create_obligation",
  "update_obligation",
  "read_contract",
  "get_order",
  "list_records",
  "list_related",
  "get_account",
  "get_product",
  "list_reports",
  "report_fields",
  "run_report",
  "add_to_dashboard",
  "create_custom_object",
  "add_object_record",
] as const;

/** The refusal a locked tool returns instead of running. */
export interface LockRefusal {
  ok: false;
  status: 409;
  error: {
    code: "pending_confirmation";
    message: string;
    details: { actionId: string; next: string };
  };
}

/**
 * Wraps the execute function of every tool in LOCKED_TOOLS so it refuses while its deal is locked.
 * The tool objects are created per turn, so changing them in place is safe.
 */
export function applyLocks<T extends Record<string, unknown>>(rc: RunCtx, tools: T): T {
  for (const [name, target] of Object.entries(LOCKED_TOOLS)) {
    const t = tools[name] as
      { execute?: (input: Input, options: unknown) => Promise<unknown> } | undefined;
    const run = t?.execute;
    if (!t || !run) continue;
    t.execute = async (input, options) => {
      const tgt = target(input);
      const lock = tgt ? await findLock(rc, tgt) : null;
      if (lock)
        return {
          ok: false,
          status: 409,
          error: {
            code: "pending_confirmation",
            message: lockMessage(lock),
            details: {
              actionId: lock.action.id,
              next: "Do not call more tools. Tell the user what is waiting for their confirmation.",
            },
          },
        } satisfies LockRefusal;
      return run(input, options);
    };
  }
  return tools;
}

/** True once any tool in this turn has asked the visitor to confirm something. */
export function awaitsConfirmation(
  steps: ReadonlyArray<{ toolResults?: ReadonlyArray<{ output?: unknown }> }>,
): boolean {
  return steps.some((s) =>
    (s.toolResults ?? []).some((r) => Boolean((r.output as { pending?: unknown } | null)?.pending)),
  );
}
