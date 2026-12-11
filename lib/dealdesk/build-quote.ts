import "server-only";
import type { Account } from "@/lib/accounts/schema";
import { INDUSTRIES } from "@/lib/accounts/schema";
import { createAccount, listAccounts, patchAccount } from "@/lib/api/endpoints/accounts";
import { addOrderLinesBatch, createOrder, getOrder } from "@/lib/api/endpoints/orders";
import { createTask } from "@/lib/api/endpoints/tasks";
import type { EndpointDef } from "@/lib/api/endpoint";
import { withLock } from "@/lib/data/lock";
import { todayIso } from "@/lib/data/records";
import { formatMoney } from "@/lib/money";
import { currentOutcome } from "@/lib/orders/deal-health";
import type { Order, OrderLine } from "@/lib/orders/types";
import { MAX_MANUAL_DISCOUNT_BPS } from "@/lib/pricing/types";
import type { z } from "zod";
import { isError, runEndpoint, runEndpointAll, type RunCtx } from "@/lib/chat/run";
import { policyFor, type PolicyResult } from "./policy";
import type { DealRequest } from "./request";
import { matchAccount } from "./account-match";
import { normalizeAccountName, resolveLine, type LineResolution } from "./resolve";
import { getRequest, type StoredRequest } from "./store";
import { summarizeRequest } from "./summary";

/**
 * build_quote_from_request, as code. From a stored, verified deal request it resolves the account and the
 * products, creates a draft order and adds every resolvable line in one batch call, then reads the
 * approval flags and the policy decision for each ask. Every write goes through the same handlers the UI
 * uses (so the API panel shows them as chatbot calls), and nothing here produces a price: the batch
 * handler prices each line with the engine. The model gets a report and suggested next steps.
 */

type Ep = EndpointDef<z.ZodType | undefined, unknown>;
const call = async <O>(
  rc: RunCtx,
  ep: unknown,
  input: unknown,
  params: Record<string, string> = {},
) => {
  const r = await runEndpoint(rc, ep as Ep, input, params);
  return isError(r)
    ? ({ ok: false, status: r.status, error: r.body.error } as const)
    : ({ ok: true, body: r.body as O } as const);
};

export type BuildFailure = { ok: false; status: number; code: string; message: string };

export interface AccountResult {
  id: string;
  name: string;
  currency: string;
  how: "matched" | "created";
  notes: string[];
}

export interface BuildReport {
  ok: true;
  request: { id: string; version: number; summary: string[] };
  account: AccountResult | null;
  order: Order | null;
  /** Lines resolved and added, each with its engine price. */
  added: Array<{ hint: string; line: OrderLine; notes: string[] }>;
  needsClarification: Array<Extract<LineResolution, { status: "needs_clarification" }>>;
  invalid: Array<Extract<LineResolution, { status: "invalid" }>>;
  approval: { path: "none" | "review" | "approval"; reasons: string[] } | null;
  policy: PolicyResult[];
  legalTaskId: string | null;
  /** The customer's discount ask, as stored. The chat surface turns it into a confirmation card in code. */
  discountAsk: DealRequest["discountAsk"];
  next: Array<{ tool: string; args: Record<string, unknown>; why: string } | { say: string }>;
}

/** What names an account: the customer's name and the optional hints a request carries. */
export type AccountAsk = DealRequest["account"] & { name: string };

const safeName = (n: string) => `"${n.replace(/\s+/g, " ").trim().slice(0, 80)}"`;

/** Two or more existing accounts are about as close: a person picks, nothing is guessed or created. */
function ambiguousAccount(name: string, candidates: Account[]): BuildFailure {
  return {
    ok: false,
    status: 409,
    code: "account_ambiguous",
    message: `${safeName(name)} is close to more than one existing account: ${candidates.map((c) => safeName(c.name)).join(", ")}. Change the customer name on the request to the one meant, or to a new name, and build again.`,
  };
}

/**
 * Finds the account by name (case, punctuation and legal suffixes ignored, then a close spelling, see
 * account-match.ts), or creates it once: a retry inside the lock finds the one just made. Shared by build_quote_from_request and find_or_create_account.
 */
export async function findOrCreateAccount(
  rc: RunCtx,
  ask: AccountAsk,
): Promise<AccountResult | BuildFailure> {
  const r = { account: ask };
  const name = ask.name;
  const key = normalizeAccountName(name);
  const find = async () => {
    // Every page: a match past the first 100 accounts must still be found, not created again.
    const r = await runEndpointAll(rc, listAccounts as Ep, {});
    const all = isError(r)
      ? ({ ok: false, status: r.status, error: r.body.error } as const)
      : ({ ok: true, body: r.body as { data: Account[] } } as const);
    if (!all.ok) return all;
    return { ok: true as const, match: matchAccount(name, all.body.data) };
  };
  const notes: string[] = [];
  const existing = await find();
  if (!existing.ok)
    return {
      ok: false,
      status: existing.status,
      code: existing.error.code,
      message: existing.error.message,
    };
  if (existing.match.kind === "ambiguous") return ambiguousAccount(name, existing.match.candidates);
  if (existing.match.kind === "exact" || existing.match.kind === "fuzzy") {
    const a = existing.match.account;
    if (existing.match.kind === "fuzzy")
      notes.push(
        `Matched the existing account ${safeName(a.name)}; the request says ${safeName(name)}. If that is a different customer, change the name on the request and build again.`,
      );
    if (r.account.currencyHint && r.account.currencyHint !== a.currency)
      notes.push(
        `The request names ${r.account.currencyHint}, but ${a.name} is billed in ${a.currency}; the order is in ${a.currency}.`,
      );
    return { id: a.id, name: a.name, currency: a.currency, how: "matched", notes };
  }
  return withLock(
    { sid: rc.sid, store: rc.store },
    `dealdesk-account:${key.slice(0, 60)}`,
    async () => {
      // Another build may have created it while this one waited for the lock: only an exact match counts.
      const again = await find();
      if (again.ok && again.match.kind === "exact")
        return {
          id: again.match.account.id,
          name: again.match.account.name,
          currency: again.match.account.currency,
          how: "matched" as const,
          notes,
        };
      const made = await call<Account>(rc, createAccount, { seed: key.slice(0, 40) || undefined });
      if (!made.ok)
        return {
          ok: false as const,
          status: made.status,
          code: made.error.code,
          message: made.error.message,
        };
      const changes: Record<string, unknown> = { name };
      if (r.account.industry && (INDUSTRIES as readonly string[]).includes(r.account.industry))
        changes.industry = r.account.industry;
      if (r.account.currencyHint) changes.currency = r.account.currencyHint;
      // An account created from an email is a new customer unless the email says otherwise. (The
      // generated default is random, which would make the same email price differently.)
      changes.customerType = r.account.customerType ?? "new";
      const patched = await call<Account>(rc, patchAccount, changes, { id: made.body.id });
      if (!patched.ok)
        return {
          ok: false as const,
          status: patched.status,
          code: patched.error.code,
          message: patched.error.message,
        };
      notes.push(
        "A new fictional account was created for this customer; its address and contacts are generated.",
      );
      return {
        id: patched.body.id,
        name: patched.body.name,
        currency: patched.body.currency,
        how: "created" as const,
        notes,
      };
    },
  );
}

export async function buildQuoteFromRequest(
  rc: RunCtx,
  ref: { requestId: string; version: number },
): Promise<BuildReport | BuildFailure> {
  const found = await getRequest(rc.store, rc.sid, ref.requestId, ref.version);
  if (!found.ok)
    return {
      ok: false,
      status: found.code === "not_found" ? 404 : found.code === "expired" ? 410 : 409,
      code: found.code === "stale" ? "stale_request" : found.code,
      message: found.message,
    };
  return buildQuote(rc, found.rec);
}

/** The build itself, from a stored request (pasted and reviewed in the chat, or sent by an MCP client). */
export async function buildQuote(
  rc: RunCtx,
  rec: StoredRequest,
): Promise<BuildReport | BuildFailure> {
  const r = rec.request;
  const report: BuildReport = {
    ok: true,
    request: { id: rec.id, version: rec.version, summary: summarizeRequest(rec, r) },
    account: null,
    order: null,
    added: [],
    needsClarification: [],
    invalid: [],
    approval: null,
    policy: policyFor(r, todayIso()),
    legalTaskId: null,
    discountAsk: r.discountAsk,
    next: [],
  };

  const resolved = r.lines.map(resolveLine);
  for (const x of resolved) {
    if (x.status === "needs_clarification") report.needsClarification.push(x);
    if (x.status === "invalid") report.invalid.push(x);
  }
  const ready = resolved.filter(
    (x): x is Extract<LineResolution, { status: "ready" }> => x.status === "ready",
  );

  if (!r.account.name) {
    report.next.push({
      say: "Ask the visitor for the customer's name; no order was created without it.",
    });
    return report;
  }
  const account = await findOrCreateAccount(rc, { ...r.account, name: r.account.name });
  if ("code" in account) return account;
  report.account = account;

  if (ready.length) {
    const created = await call<Order>(rc, createOrder, { accountId: report.account.id });
    if (!created.ok)
      return {
        ok: false,
        status: created.status,
        code: created.error.code,
        message: created.error.message,
      };
    let pending = ready;
    // One batch call. If the handler refuses some rows, report them with its reasons and add the rest once.
    for (let attempt = 0; attempt < 2 && pending.length; attempt++) {
      const res = await call<{ added: OrderLine[] }>(
        rc,
        addOrderLinesBatch,
        {
          lines: pending.map((l) => ({
            productId: l.productId,
            qty: l.qty,
            termMonths: l.termMonths,
            ...(l.selection ? { selection: l.selection } : {}),
          })),
        },
        { id: created.body.id },
      );
      if (res.ok) {
        res.body.added.forEach((line, i) =>
          report.added.push({ hint: pending[i]!.hint, line, notes: pending[i]!.notes }),
        );
        break;
      }
      const rows = (
        res.error.details as { errors?: Array<{ row: number; message: string }> } | undefined
      )?.errors;
      if (!rows?.length) {
        report.invalid.push(
          ...pending.map((l) => ({
            status: "invalid" as const,
            index: l.index,
            hint: l.hint,
            productName: l.productName,
            reasons: [res.error.message],
          })),
        );
        break;
      }
      const bad = new Set(rows.map((e) => e.row - 1));
      rows.forEach((e) => {
        const l = pending[e.row - 1];
        if (l)
          report.invalid.push({
            status: "invalid",
            index: l.index,
            hint: l.hint,
            productName: l.productName,
            reasons: [e.message],
          });
      });
      pending = pending.filter((_, i) => !bad.has(i));
    }
    const o = await call<Order>(rc, getOrder, undefined, { id: created.body.id });
    report.order = o.ok ? o.body : created.body;
    if (report.order.lines.length) {
      const h = currentOutcome(report.order);
      report.approval = { path: h.path, reasons: h.reasons };
    }
  }

  // Asks that legal decides become one task for the whole deal, through the same handler create_task uses.
  const legal = report.policy.filter((p) => p.decision === "route_to_legal");
  if (legal.length) {
    const t = await call<{ id: string }>(rc, createTask, {
      title:
        `Legal review: ${report.order?.number ?? "deal request"} for ${report.account.name}`.slice(
          0,
          120,
        ),
      note: legal
        .map((p) => `${p.ask}: ${p.reason}`)
        .join(" ")
        .slice(0, 500),
      ...(report.order ? { link: { kind: "order", id: report.order.id } } : {}),
    });
    if (t.ok) report.legalTaskId = t.body.id;
  }

  // What to do next, decided by code. In the chat, the build tool then replaces the discount steps with
  // the confirmation card it makes itself (`withDiscountCard` in lib/dealdesk/tool-core.ts).
  const o = report.order;
  const d = r.discountAsk;
  if (o?.lines.length) {
    if (d.kind === "percent") {
      if (d.percent * 100 > MAX_MANUAL_DISCOUNT_BPS)
        report.next.push({
          say: `Refuse the ${d.percent}% discount: the most a negotiated discount can be is ${MAX_MANUAL_DISCOUNT_BPS / 100}%.`,
        });
      else {
        report.next.push({
          tool: "check_deal_health",
          args: { orderId: o.id, discountPercent: d.percent },
          why: "Preview what the asked discount does to margin and approvals.",
        });
      }
    } else if (d.kind === "target_total") {
      if (d.targetTotal.currency !== o.currency)
        report.next.push({
          say: `The target is in ${d.targetTotal.currency} but the order is in ${o.currency}; ask the visitor for a target in ${o.currency}.`,
        });
      else
        report.next.push({
          say: `The customer's target is ${formatMoney(d.targetTotal.amountMinor, d.targetTotal.currency)}; a person works out and applies the discount that reaches it.`,
        });
    } else if (d.kind === "per_unit")
      report.next.push({
        say: "The customer named a per-unit price. It is recorded on the request; do not convert it yourself. Offer a percent discount instead if the visitor wants one.",
      });
  }
  if (report.needsClarification.length || report.invalid.length)
    report.next.push({
      say: "Tell the visitor which lines need a decision and why, using the reasons given.",
    });
  return report;
}
