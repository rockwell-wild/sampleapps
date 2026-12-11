import "server-only";
import { z } from "zod";
import { ACCOUNT_CURRENCIES, INDUSTRIES } from "@/lib/accounts/schema";
import { configureProduct, getProductEndpoint, listProducts } from "@/lib/api/endpoints/catalog";
import { getOrder, listOrders } from "@/lib/api/endpoints/orders";
import { quoteLine } from "@/lib/api/endpoints/pricing";
import { lineInputSchema } from "@/lib/api/endpoints/schemas";
import { getProduct } from "@/lib/catalog";
import { CHAT } from "@/lib/chat/config";
import { readAs } from "@/lib/chat/read";
import { isError, runEndpointAll, type RunCtx } from "@/lib/chat/run";
import { orderCard, orderDetailView, quoteCard, quoteView, safeText } from "@/lib/chat/summarize";
import type { ChatCard, ToolOutput } from "@/lib/chat/types";
import { percentDiscountCard, targetDiscountCard } from "@/lib/chat/tools/discount-card";
import { type Kit, asId, type Body } from "@/lib/chat/tools/kit";
import { formatBps, formatMoney } from "@/lib/money";
import { currentOutcome, whatIf, type Outcome } from "@/lib/orders/deal-health";
import { orderNet } from "@/lib/orders/totals";
import type { Order } from "@/lib/orders/types";
import type { OrderSummary } from "@/lib/orders/summary";
import type { PricedLine } from "@/lib/pricing/types";
import { MAX_MANUAL_DISCOUNT_BPS } from "@/lib/pricing/types";
import {
  buildQuote,
  buildQuoteFromRequest,
  findOrCreateAccount,
  type BuildReport,
} from "./build-quote";
import { createHandoff, HANDOFF_PATH, suggestedDiscountBps } from "./handoff";
import { injectionSignals } from "./injection";
import {
  CUSTOMER_TYPES,
  NONSTANDARD_CATEGORIES,
  dealRequestSchema,
  discountAskSchema,
  type DealRequest,
} from "./request";
import { saveRequest } from "./store";
import { discountText } from "./summary";

/**
 * The one definition of every tool the chat assistant and the MCP server share: name, description, strict
 * input schema and what it does. `lib/chat/tools/*` wraps each in an AI SDK tool and `lib/mcp/server.ts`
 * registers the same object with the MCP server, so the two cannot drift: a change here changes both,
 * and `tests/unit/tool-core.test.ts` checks that each surface uses these schemas and descriptions.
 *
 * Every tool runs the same `defineEndpoint` handlers the UI calls over HTTP, in process (through the
 * kit's `call`, `step` and `readAs`). None of them produces a price: the engine prices every line, and
 * money in a result is formatted by code from an engine figure or from what the customer wrote.
 *
 * Two tools are not shared as-is. build_quote_from_request takes a reviewed request by reference in the
 * chat (the model never sees the email) and the structured request itself over MCP (the client's model
 * read the email); both build through `buildQuote`. find_or_create_account is MCP only: the chat already
 * finds accounts through the build, and every chat tool costs tokens on each step of the free plan.
 *
 * Where the surfaces differ, it is in what follows a result. The chat assistant can ask the visitor to
 * confirm a discount (a confirmation card); an MCP client cannot, so the server answers a discount or
 * approval ask with `status: "approval_required"` and a plain explanation, and never applies one.
 */

export type Surface = "chat" | "mcp";

export interface CoreTool<S extends z.ZodType = z.ZodType> {
  /** What the model reads. The chat text is unchanged from before the split. */
  description: (s: Surface) => string;
  input: S;
  /** Changes nothing. Sent to MCP clients as `readOnlyHint`. */
  readOnly: boolean;
  run: (k: Kit, input: z.output<S>, s: Surface) => Promise<ToolOutput>;
}

const def = <S extends z.ZodType>(t: CoreTool<S>): CoreTool<S> => t;
const same = (text: string) => () => text;

/** A discount or approval the MCP surface cannot act on, explained in plain words. */
export interface ApprovalRequired {
  status: "approval_required";
  /** Apart from `approval`, which is the deal rules' own result (path and reasons) in a build report. */
  approvalRequired: { explanation: string; asks: string[] };
}

const approvalRequired = (explanation: string, asks: string[]): ApprovalRequired => ({
  status: "approval_required",
  approvalRequired: { explanation, asks: asks.slice(0, 8) },
});

const NO_DISCOUNT_HERE =
  "This server never applies a discount, signs, amends or deletes anything. A person applies a discount in the Quote-to-Cash app, where it goes through the approval rules.";

const productId = z.string().regex(/^[a-z0-9_-]{1,40}$/);

/* --------------------------------- catalog -------------------------------- */

const search_catalog = def({
  description: same(
    "Search the product catalog by keyword and optional category (Software, Services, Hardware, Support).",
  ),
  input: z.strictObject({
    query: z.string().trim().max(80).optional(),
    category: z.enum(["Software", "Services", "Hardware", "Support"]).optional(),
  }),
  readOnly: true,
  run: (k, i) =>
    k.call<{ data: Body[] }>(listProducts, i, {}, (b) => ({
      data: b.data.slice(0, 15).map((p) => ({
        id: p.id,
        name: p.name,
        category: p.category,
        kind: p.kind,
        unit: p.unit,
        billing: p.billing,
      })),
    })),
});

const get_product = def({
  description: same(
    "Read one catalog product's pricing rules summary (not its full configuration model).",
  ),
  input: z.strictObject({ productId }),
  readOnly: true,
  run: (k, i) =>
    k.call<Body>(getProductEndpoint, undefined, { id: i.productId }, (p) => ({
      data: {
        id: p.id,
        name: p.name,
        category: p.category,
        kind: p.kind,
        unit: p.unit,
        billing: p.billing,
        minQty: p.minQty,
        maxQty: p.maxQty,
        termOptions: p.termOptions,
        configurable: Boolean(p.config),
      },
    })),
});

const configure_product = def({
  description: same(
    "Check a product configuration against its rules. Returns whether it is valid, violations, and why options are unavailable.",
  ),
  input: z.strictObject({
    productId,
    qty: z.number().int().min(1).max(100_000),
    selection: z.record(z.string(), z.union([z.string(), z.array(z.string())])),
  }),
  readOnly: true,
  run: (k, i) =>
    k.call<Body>(
      configureProduct,
      { qty: i.qty, selection: i.selection },
      { id: i.productId },
      (b) => ({ data: b }),
    ),
});

const price_line = def({
  description: (s) =>
    s === "chat"
      ? "Hypothetical what-if pricing only: price a product at a quantity and term the visitor gave, with the full explainable price trace. Does not change anything and does NOT read an existing order line: to explain an existing line or price, use get_order."
      : "Hypothetical what-if pricing only: the engine prices a product at a quantity and term, with the full explainable price trace. Does not change anything and does NOT read an existing order line: to explain an existing line or price, use explain_line_price or get_order.",
  input: lineInputSchema.extend({ accountId: asId.account.optional() }),
  readOnly: true,
  run: (k, i) =>
    k.call<PricedLine>(quoteLine, i, {}, (r) => ({
      data: quoteView(r),
      card: quoteCard(r, getProduct(i.productId)?.name ?? i.productId),
    })),
});

/* --------------------------------- account -------------------------------- */

const find_or_create_account = def({
  description: same(
    "Find a customer account by name (case, punctuation and legal suffixes such as Inc or GmbH are ignored), or create it once with generated fictional details when none matches. A close spelling (a typo, Intl for International, a missing space) matches too and says so in notes; two equally close accounts return account_ambiguous instead of a guess. Optional hints set the new account's industry, currency and customer type; an existing account is never changed.",
  ),
  input: z.strictObject({
    name: z.string().trim().min(1).max(80),
    industry: z.enum(INDUSTRIES).optional(),
    currency: z.enum(ACCOUNT_CURRENCIES).optional(),
    customerType: z.enum(CUSTOMER_TYPES).optional(),
  }),
  readOnly: false,
  run: async (k, i) => {
    const r = await findOrCreateAccount(k.rc, {
      name: i.name,
      industry: i.industry,
      currencyHint: i.currency,
      customerType: i.customerType,
    });
    if ("code" in r) return k.err(r.status, r.code, r.message);
    const card: ChatCard = {
      kind: "account",
      id: r.id,
      title: r.name,
      subtitle: r.currency,
      status: r.how === "created" ? "Created" : "Matched an existing account",
      href: `/quote-to-cash/accounts/${r.id}`,
    };
    return k.ok(
      { id: r.id, name: safeText(r.name, 80), currency: r.currency, how: r.how, notes: r.notes },
      card,
      r.how === "created" ? 201 : 200,
    );
  },
});

/* ---------------------------------- order --------------------------------- */

const get_order = def({
  description: same(
    "Read one order by id (ord_xxxxxxxx) or number (ORD-0004): every line with its stored quantity, term and net price, and the stored price trace (each pricing step, whether it applied and why). Use this to explain an existing line or price. Pass lineId or product to focus on one line of a large order. Read-only.",
  ),
  input: z.strictObject({
    order: z
      .string()
      .regex(/^(ord_[a-z0-9]{8}|ORD-\d{4,6})$/i, "Expected ord_xxxxxxxx or ORD-0001"),
    lineId: z
      .string()
      .regex(/^[a-z]{3}_[a-z0-9]{8}$/)
      .optional(),
    product: z.string().trim().min(1).max(60).optional(),
  }),
  readOnly: true,
  run: async (k, i) => {
    let orderId = i.order.toLowerCase();
    if (!orderId.startsWith("ord_")) {
      // A visible order number: find its id through the same list handler the UI uses.
      const r = await runEndpointAll(k.rc, listOrders);
      if (isError(r)) return k.err(r.status, "lookup_failed", "Could not look up that order.");
      const found = (r.body as { data: OrderSummary[] }).data.find(
        (o) => o.number.toLowerCase() === i.order.toLowerCase(),
      );
      if (!found) return k.err(404, "not_found", "No order with that number");
      orderId = found.id;
    }
    return k.call<Order>(getOrder, undefined, { id: orderId }, (o) => {
      const card = orderCard(o);
      // Everything the model receives (data, card and wrapper) stays under the tool-result cap.
      const overhead = JSON.stringify({ ok: true, status: 200, card, data: null }).length;
      return {
        data: orderDetailView(o, {
          lineId: i.lineId,
          product: i.product,
          budget: CHAT.maxToolOutputChars - overhead,
        }),
        card,
      };
    });
  },
});

const explain_line_price = def({
  description: same(
    "Read only. The stored price trace of an order's lines as short steps written by code (list, options, volume tier, promotion, ramp, negotiated discount, net, rebate), each with its amount and reason. Use it to explain a price: name the step a discount came from, and never compute one yourself.",
  ),
  input: z.strictObject({
    orderId: asId.order,
    lineId: z
      .string()
      .regex(/^ln_[a-z0-9]{8}$/)
      .optional(),
    product: z.string().trim().min(1).max(60).optional(),
  }),
  readOnly: true,
  run: async (k, i) => {
    const o = await readAs<Order>(k.rc, "order", i.orderId);
    if (!o) return k.err(404, "not_found", "Order not found");
    const needle = i.product?.toLowerCase();
    const lines = o.lines.filter((l) =>
      i.lineId
        ? l.id === i.lineId
        : needle
          ? `${l.productName} ${l.sku}`.toLowerCase().includes(needle)
          : true,
    );
    if (!lines.length) return k.err(404, "no_lines", "No line on that order matches.");
    const money = (n: number) => formatMoney(n, o.currency);
    const shown = lines.slice(0, 4).map((l) => {
      const applied = l.pricing.steps.filter((st) => st.applied);
      return {
        lineId: l.id,
        product: l.productName,
        qty: l.qty,
        termMonths: l.termMonths,
        steps: applied.map((st) =>
          safeText(
            st.kind === "list" || st.kind === "net"
              ? `${st.label}: ${money(st.runningMinor)}. ${st.reason}`
              : `${st.label}: ${st.deltaMinor < 0 ? "-" : "+"}${money(Math.abs(st.deltaMinor))}. ${st.reason}`,
            200,
          ),
        ),
        notApplied: l.pricing.steps.length - applied.length,
        net: money(l.pricing.netTotalMinor),
      };
    });
    return k.ok({
      order: o.number,
      lines: shown,
      ...(lines.length > shown.length
        ? { note: `${lines.length - shown.length} more lines; ask for one by lineId.` }
        : {}),
    });
  },
});

const APPROVAL_LABEL = {
  none: "No approval needed",
  review: "Contract needs approval before signing",
  approval: "Discount needs approval first",
} as const;

const check_deal_health = def({
  description: (s) =>
    s === "chat"
      ? "Read only. Preview what one flat discount on every line of a DRAFT order would do: net total, margin, and which approvals it triggers (contract approval, or discount approval first), without changing anything. To actually apply a discount, use adjust_order_pricing."
      : `Read only. Preview what one flat discount on every line of a DRAFT order would do: net total, margin, and which approvals it triggers (contract approval, or discount approval first), without changing anything. Any discount above zero comes back as approval_required: ${NO_DISCOUNT_HERE}`,
  input: z.strictObject({
    orderId: asId.order,
    discountPercent: z.number().min(0).max(40),
  }),
  readOnly: true,
  run: async (k, i, s) => {
    const o = await readAs<Order>(k.rc, "order", i.orderId);
    if (!o) return k.err(404, "not_found", "Order not found");
    if (!o.lines.length) return k.err(409, "no_lines", "The order has no lines yet.");
    const now = currentOutcome(o);
    const next = whatIf(o, Math.round(i.discountPercent * 100));
    if (!next) return k.err(422, "not_previewable", "A line on this order cannot be previewed.");
    const show = (x: Outcome) => ({
      net: formatMoney(x.netMinor, o.currency),
      margin: x.marginBps === null ? "n/a" : formatBps(x.marginBps),
      approval: APPROVAL_LABEL[x.path],
    });
    const view = {
      order: o.number,
      current: show(now),
      withDiscount: { percent: i.discountPercent, ...show(next) },
      reasons: next.reasons.slice(0, 4),
    };
    if (s === "chat")
      return k.ok({
        ...view,
        note: "Nothing was changed. To apply it, use adjust_order_pricing, which asks the user to confirm.",
      });
    if (i.discountPercent <= 0)
      return k.ok({ status: "ok", ...view, note: "Nothing was changed." });
    return k.ok({
      ...view,
      ...approvalRequired(
        `Nothing was changed. ${NO_DISCOUNT_HERE} At ${i.discountPercent}% the deal rules say: ${APPROVAL_LABEL[next.path]}.`,
        [`${i.discountPercent}% discount on ${o.number}`, ...next.reasons.slice(0, 4)],
      ),
    });
  },
});

/* ------------------------------- deal desk -------------------------------- */

const DECISION_LABEL = {
  allowed: "Allowed",
  needs_approval: "Needs approval",
  route_to_legal: "Sent to legal",
  refuse: "Refused",
} as const;

/** The order card plus what the visitor must know whatever the model writes: policy and open lines. */
export function buildCard(r: BuildReport, card: ChatCard): ChatCard {
  const facts = [
    ...(card.facts ?? []),
    ...r.policy.map((p) => safeText(`${DECISION_LABEL[p.decision]}: ${p.ask}`, 120)),
    ...(r.needsClarification.length + r.invalid.length
      ? [`${r.needsClarification.length + r.invalid.length} requested line(s) need a decision`]
      : []),
    ...(r.legalTaskId ? ["Legal review task created"] : []),
  ];
  return { ...card, facts: facts.slice(0, 10) };
}

/** The build report as the model sees it: short, formatted by code, and under the tool-result cap. */
export function buildView(r: BuildReport) {
  const o = r.order;
  const view = {
    request: r.request.summary.map((l) => safeText(l, 200)),
    account: r.account
      ? {
          id: r.account.id,
          name: safeText(r.account.name, 80),
          how: r.account.how,
          notes: r.account.notes,
        }
      : null,
    order: o
      ? {
          id: o.id,
          number: o.number,
          currency: o.currency,
          netTotal: formatMoney(orderNet(o), o.currency),
          lines: r.added.map(({ hint, line, notes }) => ({
            lineId: line.id,
            product: line.productName,
            fromRequest: safeText(hint, 60),
            qty: line.qty,
            termMonths: line.termMonths,
            net: formatMoney(line.pricing.netTotalMinor, o.currency),
            ...(notes.length ? { notes } : {}),
          })),
        }
      : null,
    needsClarification: r.needsClarification.map((c) => ({
      line: c.index + 1,
      asked: safeText(c.hint, 60),
      reason: safeText(c.reason, 160),
      ...(c.candidates ? { candidates: c.candidates.map((x) => `${x.name} (${x.sku})`) } : {}),
    })),
    notAdded: r.invalid.map((c) => ({
      line: c.index + 1,
      asked: safeText(c.hint, 60),
      product: c.productName,
      reasons: c.reasons.slice(0, 3),
    })),
    approval: r.approval,
    policy: r.policy.map((p) => ({
      ask: safeText(p.ask, 120),
      category: p.category,
      decision: p.decision,
      reason: p.reason,
    })),
    legalTask: r.legalTaskId,
    next: r.next,
  };
  // Keep under the cap: notes go first, then trailing lines.
  const fits = () => JSON.stringify(view).length <= CHAT.maxToolOutputChars - 400;
  if (!fits() && view.order)
    view.order.lines = view.order.lines.map(({ notes: _n, ...l }) => (void _n, l));
  while (!fits() && view.order && view.order.lines.length > 1) view.order.lines.pop();
  return view;
}

/** Tools the chat build report may suggest that an MCP client does not have. */
const CHAT_ONLY_NEXT = new Set(["adjust_order_pricing", "propose_target_discount"]);

/**
 * The MCP build result: the same view, with chat-only next steps removed, and `approval_required` when
 * the request asks for a discount or anything in it needs a person's approval.
 */
export function mcpBuildView(r: BuildReport, request: DealRequest) {
  const view = buildView(r);
  const next = view.next.filter((n) => !("tool" in n) || !CHAT_ONLY_NEXT.has(n.tool));
  const asks: string[] = [];
  const why: string[] = [];
  const d = request.discountAsk;
  // A discount ask matters once there is an order to discount.
  if (d.kind !== "none" && r.order?.lines.length) {
    const text = discountText(request);
    asks.push(`Discount ask: ${text}`);
    why.push(
      d.kind === "percent" && d.percent * 100 > MAX_MANUAL_DISCOUNT_BPS
        ? `The customer asks for ${text}, more than the ${MAX_MANUAL_DISCOUNT_BPS / 100}% limit on a negotiated discount, so it cannot be granted as asked.`
        : `The customer asks for ${text}. ${NO_DISCOUNT_HERE}`,
    );
  }
  if (r.approval && r.approval.path !== "none") {
    asks.push(`${APPROVAL_LABEL[r.approval.path]}: ${r.approval.reasons.join("; ")}`.slice(0, 200));
    why.push(`${APPROVAL_LABEL[r.approval.path]}, because ${r.approval.reasons.join("; ")}.`);
  }
  for (const p of r.policy)
    if (p.decision === "needs_approval" || p.decision === "route_to_legal") {
      asks.push(safeText(`${DECISION_LABEL[p.decision]}: ${p.ask}`, 160));
      why.push(safeText(p.reason, 200));
    }
  const out = { ...view, next };
  return asks.length
    ? { ...out, ...approvalRequired(why.join(" ").slice(0, 1200), asks) }
    : { status: "ok" as const, ...out };
}

/**
 * A build that needs a person gets a review link: the page shows the order, the asks and the engine's
 * preview, and a person applies the discount there (lib/dealdesk/handoff.ts). Only with an order to
 * review and an origin to link to.
 */
export async function withReviewLink<V extends ReturnType<typeof mcpBuildView>>(
  rc: RunCtx,
  view: V,
  r: BuildReport,
  request: DealRequest,
) {
  if (view.status !== "approval_required" || !r.order?.lines.length || !rc.origin) return view;
  const { id, expiresInSeconds } = await createHandoff(rc.store, {
    sid: rc.sid,
    orderId: r.order.id,
    orderNumber: r.order.number,
    asks: view.approvalRequired.asks,
    explanation: view.approvalRequired.explanation,
    suggestedBps: suggestedDiscountBps(request.discountAsk, r.order),
  });
  return {
    ...view,
    review: {
      url: `${rc.origin}${HANDOFF_PATH}/${id}`,
      expiresInSeconds,
      note: "Give this link to a person. They see the order and the asks, and can apply the discount through the approval rules. Read the order again afterwards with get_order.",
    },
  };
}

/** Chat: a request pasted and reviewed in the chat, named by id and version. */
const build_quote_from_request_chat = def({
  description: same(
    "Build a draft quote from a deal request the visitor pasted and reviewed (id dr_xxxxxxxx and its version). Code resolves the account and products, creates a draft order with every resolvable line in one batch call, and returns engine prices, lines that need a decision, approval flags, a policy decision for each non-standard ask, and the next steps. When the customer asks for a discount within policy, code also shows the visitor the discount confirmation card in this same result; explain it, do not call another discount tool. You never see the email; never invent its contents.",
  ),
  input: z.strictObject({
    requestId: z.string().regex(/^dr_[a-z0-9]{8}$/, "Expected a deal request id like dr_xxxxxxxx"),
    version: z.number().int().min(1).max(1000),
  }),
  readOnly: false,
  run: async (k, i) => {
    const r = await buildQuoteFromRequest(k.rc, i);
    if (!r.ok) return k.err(r.status, r.code, r.message);
    return withDiscountCard(
      k,
      r,
      k.ok(
        buildView(r),
        r.order ? buildCard(r, orderCard(r.order)) : undefined,
        r.order ? 201 : 200,
      ),
    );
  },
});

/** Next steps the confirmation card made by code replaces. */
const DISCOUNT_NEXT = new Set([
  "check_deal_health",
  "adjust_order_pricing",
  "propose_target_discount",
]);

/**
 * Chat: turns the customer's discount ask into the confirmation card in code, in the same tool result as
 * the build, so the visitor sees it without a second model call. Same planning and checks as
 * adjust_order_pricing and propose_target_discount (lib/chat/tools/discount-card.ts); nothing is applied
 * until the visitor confirms. An ask over the limit or a target in another currency stays a `say` step.
 */
export async function withDiscountCard(
  k: Kit,
  r: BuildReport,
  built: ToolOutput,
): Promise<ToolOutput> {
  const o = r.order;
  const d = r.discountAsk;
  if (!o?.lines.length || !built.ok) return built;
  let card: ToolOutput | null = null;
  if (d.kind === "percent" && d.percent * 100 <= MAX_MANUAL_DISCOUNT_BPS)
    card = await percentDiscountCard(k, o, { percent: d.percent, reason: "Customer request" });
  else if (d.kind === "target_total" && d.targetTotal.currency === o.currency)
    card = await targetDiscountCard(k, o, d.targetTotal);
  if (!card) return built;
  const view = built.data as ReturnType<typeof buildView>;
  const next = view.next.filter((n) => !("tool" in n) || !DISCOUNT_NEXT.has(n.tool));
  if (card.pending)
    return {
      ...built,
      pending: card.pending,
      data: {
        ...view,
        discount: card.data,
        next: [
          {
            say: `A confirmation card for "${card.pending.summary}" is shown to the visitor. Explain it with its facts; nothing is discounted until the visitor confirms.`,
          },
          ...next,
        ],
      },
    };
  // No card: the order already meets the target, or code refused (limit, locked, access).
  const why = card.ok
    ? String((card.data as { note?: string } | undefined)?.note ?? "No discount is needed.")
    : (card.error?.message ?? "The discount could not be proposed.");
  return { ...built, data: { ...view, next: [{ say: why }, ...next] } };
}

/**
 * MCP: the client's own model has read the email and sends the request already structured. Code takes
 * it from there exactly as for a pasted one: it is validated strictly, stored, and built by `buildQuote`.
 */
export const mcpDealRequestSchema = z.strictObject({
  account: dealRequestSchema.shape.account.describe(
    "The customer. name is required to build an order; industry, customerType and currencyHint only when the customer states them.",
  ),
  lines: dealRequestSchema.shape.lines.describe(
    "One entry per product the customer asks for, in their own words (productHint), with quantity and term in months when stated. Never a price.",
  ),
  discountAsk: discountAskSchema.describe(
    "What the customer asks for on price, as they wrote it: none, a percent, a target total or a per-unit figure (integer minor units, for example cents). Code turns it into a discount proposal; this server never applies one.",
  ),
  startDate: dealRequestSchema.shape.startDate,
  paymentTermsAsk: dealRequestSchema.shape.paymentTermsAsk,
  nonStandardAsks: z
    .array(
      z.strictObject({
        category: z.enum(NONSTANDARD_CATEGORIES),
        text: z.string().trim().min(1).max(120),
      }),
    )
    .max(10)
    .default([])
    .describe("Asks outside standard terms, each with a category. Code decides each one."),
  missing: z
    .array(z.string().trim().min(1).max(80))
    .max(10)
    .default([])
    .describe("What the customer did not state that a quote needs."),
});

const build_quote_from_request_mcp = def({
  description: same(
    "Build a draft quote from a customer request you have already read and structured as a DealRequest: the customer, the products they ask for in their own words, any discount ask, and any non-standard terms. Code resolves the account and products, creates a draft order with every resolvable line, and returns engine prices, lines that need a decision, approval flags and a policy decision for each non-standard ask. Never send a price you worked out: only figures the customer wrote. A discount or approval ask comes back as approval_required with review.url, a link to give a person, who can apply the discount there through the approval rules; this server never applies a discount itself.",
  ),
  input: mcpDealRequestSchema,
  readOnly: false,
  run: async (k, i) => {
    const request: DealRequest = dealRequestSchema.parse({ ...i, evidence: {} });
    const text = [
      request.account.name ?? "",
      ...request.lines.map((l) => `${l.productHint} ${l.optionHints.join(" ")}`),
      ...request.nonStandardAsks.map((n) => n.text),
      ...request.missing,
    ].join("\n");
    const rec = await saveRequest(k.rc.store, k.rc.sid, request, [], {
      signals: injectionSignals(text),
      source: "agent",
    });
    const r = await buildQuote(k.rc, rec);
    if (!r.ok) return k.err(r.status, r.code, r.message);
    return k.ok(
      await withReviewLink(k.rc, mcpBuildView(r, request), r, request),
      r.order ? buildCard(r, orderCard(r.order)) : undefined,
      r.order ? 201 : 200,
    );
  },
});

/* --------------------------------- surfaces -------------------------------- */

/** Defined once, used by both surfaces with the same name, schema and code. */
export const SHARED_TOOLS = {
  search_catalog,
  get_product,
  configure_product,
  price_line,
  get_order,
  explain_line_price,
  check_deal_health,
} as const;

/** The MCP server's tools, in the order clients list them. */
export const MCP_TOOLS = {
  search_catalog,
  get_product,
  configure_product,
  price_line,
  find_or_create_account,
  build_quote_from_request: build_quote_from_request_mcp,
  get_order,
  explain_line_price,
  check_deal_health,
} as const;

/** The chat's build tool takes a reference to a reviewed request instead of the request itself. */
export const CHAT_BUILD_QUOTE = build_quote_from_request_chat;

export type SharedToolName = keyof typeof SHARED_TOOLS;
export type McpToolName = keyof typeof MCP_TOOLS;
