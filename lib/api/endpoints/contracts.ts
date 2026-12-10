import "server-only";
import { withLock } from "@/lib/data/lock";
import { z } from "zod";
import type { Account } from "@/lib/accounts/schema";
import { ApiError, notFound } from "@/lib/api/errors";
import { defineEndpoint, json, type HandlerCtx } from "@/lib/api/endpoint";
import {
  contract,
  contractApprovalSchema,
  contractPage,
  contractVersion,
  suggestion,
} from "@/lib/api/responses/work";
import { order as orderSchema } from "@/lib/api/responses/commerce";
import { assertOwner, need } from "@/lib/access/enforce";
import { appendAudit, appendStatus } from "@/lib/contracts/trail";
import { auditEvent, createContractRecord, signContract } from "@/lib/contracts/service";
import { fireContractSigned } from "@/lib/obligations/engine";
import { signatureMarkSchema } from "@/lib/contracts/signature-mark";
import { MAX_LINES_PER_ORDER } from "@/lib/orders/types";
import { buildLine, repriceLine } from "@/lib/orders/lines";
import { renewalLines } from "@/lib/orders/renewal";
import { MAX_UPLIFT_BPS } from "@/lib/pricing/types";
import type { Asset } from "@/lib/assets/types";
import { contractApproval } from "@/lib/contracts/approval-rule";
import { canTransition, isEditable, nextStatuses } from "@/lib/contracts/state";
import { TERM_IDS } from "@/lib/contracts/optional-terms";
import { approvalState, canGenerateContract } from "@/lib/orders/approval";
import { generateContractDoc } from "@/lib/contracts/template";
import {
  MAX_DOC_BYTES,
  MAX_VERSIONS,
  type CommentThread,
  type Contract,
  type ContractStatus,
  type ContractVersion,
  type Reply,
  type Reviewer,
} from "@/lib/contracts/types";
import { getRecord, listRecords, newId, putRecord, todayIso, expectRev } from "@/lib/data/records";
import {
  changeIdGenerator,
  listChanges,
  listCommentAnchors,
  parseDoc,
  pendingChangeCount,
  pruneMeta,
  resolveChange,
  suggestReplace,
  type ChangeMetaMap,
} from "@/lib/editor/changes";
import type { Order } from "@/lib/orders/types";
import { idPattern } from "@/lib/ids";
import { SEQ, nextNumber } from "@/lib/data/sequence";
import { paginate, pageParams } from "@/lib/data/page";

const now = () => new Date().toISOString();
const idRe = /^[a-z0-9_]{1,60}$/;
const text = (max: number) => z.string().trim().min(1).max(max);

const replySchema = z.strictObject({
  id: z.string().regex(idRe),
  author: text(60),
  authorKind: z.enum(["user", "assistant"]),
  createdAt: z.string().max(40),
  body: text(2000),
});
const threadSchema = z.strictObject({
  id: z.string().regex(idRe),
  author: text(60),
  authorKind: z.enum(["user", "assistant"]),
  createdAt: z.string().max(40),
  body: text(2000),
  resolved: z.boolean(),
  replies: z.array(replySchema).max(50),
});
const metaSchema = z.record(
  z.string().regex(idRe),
  z.strictObject({
    author: text(60),
    authorKind: z.enum(["user", "assistant"]),
    createdAt: z.string().max(40),
  }),
);

async function loadContract(ctx: HandlerCtx): Promise<Contract> {
  const c = await getRecord<Contract>(ctx, "contract", ctx.params.id!);
  if (!c) throw notFound("Contract");
  return c;
}

function assertEditable(c: Contract) {
  if (!isEditable(c.status)) {
    throw new ApiError(
      409,
      "locked",
      `This contract is ${c.status.replace("_", " ")} and can no longer be edited`,
    );
  }
}

/** Persist a new version snapshot + updated contract. */
async function commit(
  ctx: HandlerCtx,
  c: Contract,
  patch: Partial<Contract>,
  note: string,
  author: string,
  auditType: "version_saved" | "suggestion" | "change_resolved" = "version_saved",
): Promise<Contract> {
  if (c.versions.length >= MAX_VERSIONS) {
    throw new ApiError(
      409,
      "limit_reached",
      `At most ${MAX_VERSIONS} versions per contract in the demo`,
    );
  }
  const n = c.version + 1;
  const doc = patch.doc ?? c.doc;
  const node = parseDoc(doc);
  const t = now();
  const next: Contract = {
    ...c,
    ...patch,
    changeMeta: pruneMeta(node, patch.changeMeta ?? c.changeMeta),
    version: n,
    versions: [
      ...c.versions,
      {
        n,
        createdAt: t,
        author,
        note,
        pendingChanges: pendingChangeCount(node),
        comments: listCommentAnchors(node).length,
      },
    ],
    audit: appendAudit(c.audit, auditEvent(auditType, `Version ${n}: ${note}`, author, t)),
    rev: c.rev + 1,
    updatedAt: t,
  };
  const snapshot: ContractVersion = { id: `${c.id}_v${n}`, contractId: c.id, n, doc, createdAt: t };
  await putRecord(ctx, "contractver", snapshot, true);
  await putRecord(ctx, "contract", next, false);
  return next;
}

export const listContracts = defineEndpoint({
  name: "contracts.list",
  method: "GET",
  path: "/api/v1/contracts",
  output: contractPage,
  input: z.strictObject(pageParams),
  async run(ctx, input) {
    const page = paginate(await listRecords<Contract>(ctx, "contract"), input);
    const data = page.data.map(({ doc: _doc, ...rest }) => {
      void _doc;
      return rest;
    });
    return json({ ...page, data });
  },
});

export const getContract = defineEndpoint({
  name: "contracts.get",
  method: "GET",
  path: "/api/v1/contracts/:id",
  output: contract,
  async run(ctx) {
    return json(await loadContract(ctx));
  },
});

/** Generate an MSA plus Order Form from the order. One contract per order. */
export const createContract = defineEndpoint({
  name: "contracts.create",
  method: "POST",
  path: "/api/v1/contracts",
  output: contract,
  input: z.strictObject({
    orderId: z.string().regex(idPattern("ord")),
    /** Optional clauses to include (ids from the optional terms library). */
    terms: z.array(z.enum(TERM_IDS)).max(TERM_IDS.length).optional(),
  }),
  run: (ctx, input) =>
    withLock(ctx, `order:${input.orderId}`, async () => {
      const order = await getRecord<Order>(ctx, "order", input.orderId);
      if (!order) throw notFound("Order");
      // Generating a contract locks the order, so it takes the order's owner (or a manager).
      await assertOwner(ctx, "order", order);
      if (order.lines.length === 0)
        throw new ApiError(
          409,
          "order_empty",
          "Add at least one line to the order before generating a contract",
        );
      if (!canGenerateContract(order))
        throw new ApiError(
          409,
          "approval_required",
          "Discounts above the approval limit need approval before a contract can be generated",
          { state: approvalState(order) },
        );
      const existing = (await listRecords<Contract>(ctx, "contract")).find(
        (c) => c.orderId === order.id && c.kind === "master",
      );
      if (existing)
        throw new ApiError(409, "contract_exists", "A contract already exists for this order", {
          contractId: existing.id,
        });
      const account = await getRecord<Account>(ctx, "account", order.accountId);
      if (!account) throw notFound("Account");

      const number = await nextNumber(ctx, SEQ.contract);
      // A renewal takes effect when the term it renews ends; anything else from today.
      const effectiveDate = order.startsOn ?? todayIso();
      const contract = await createContractRecord(ctx, {
        kind: "master",
        number,
        // The deal's owner keeps it, whoever generated the contract.
        ...(order.ownerId ? { ownerId: order.ownerId } : {}),
        orderId: order.id,
        accountId: account.id,
        doc: generateContractDoc({
          account,
          order,
          effectiveDate,
          terms: input.terms,
        }),
        effectiveDate,
        orderRev: order.rev,
        note: input.terms?.length
          ? `Generated from template with ${input.terms.length} optional term${input.terms.length === 1 ? "" : "s"}`
          : "Generated from template",
      });
      return json(contract, 201);
    }),
});

/** Save the editor's current state as a new version. */
export const saveDocument = defineEndpoint({
  name: "contracts.saveDocument",
  method: "PUT",
  path: "/api/v1/contracts/:id/document",
  output: contract,
  maxBodyBytes: MAX_DOC_BYTES,
  input: z.strictObject({
    doc: z.record(z.string(), z.unknown()),
    changeMeta: metaSchema,
    comments: z.record(z.string().regex(idRe), threadSchema),
    threads: z.record(z.string().regex(idRe), z.array(replySchema).max(50)),
    note: z.string().trim().max(200).optional(),
    rev: z.number().int().nonnegative(),
  }),
  async run(ctx, input) {
    const c = await loadContract(ctx);
    assertEditable(c);
    expectRev(ctx, "contract", c, input.rev);
    let node;
    try {
      node = parseDoc(input.doc);
    } catch {
      throw new ApiError(422, "invalid_document", "The document is not valid");
    }
    // Comment threads must correspond to anchors in the document; thread replies to existing changes.
    const anchors = new Set(listCommentAnchors(node).map((a) => a.id));
    const comments: Record<string, CommentThread> = {};
    for (const [id, t] of Object.entries(input.comments)) if (anchors.has(id)) comments[id] = t;
    const live = new Set(listChanges(node).map((x) => x.id));
    const threads: Record<string, Reply[]> = {};
    for (const [id, r] of Object.entries(input.threads)) if (live.has(id)) threads[id] = r;

    const unchanged =
      JSON.stringify(node.toJSON()) === JSON.stringify(parseDoc(c.doc).toJSON()) &&
      JSON.stringify(comments) === JSON.stringify(c.comments) &&
      JSON.stringify(threads) === JSON.stringify(c.threads);
    if (unchanged) return json(c);

    const next = await commit(
      ctx,
      c,
      { doc: input.doc, changeMeta: input.changeMeta as ChangeMetaMap, comments, threads },
      input.note || "Saved",
      "You",
    );
    return json(next);
  },
});

export const transitionContract = defineEndpoint({
  name: "contracts.transition",
  method: "POST",
  path: "/api/v1/contracts/:id/transition",
  output: contract,
  input: z.strictObject({
    to: z.enum(["draft", "in_review", "approved"]),
    /** Act as an invited reviewer (from a shared review link). */
    reviewerId: z.string().regex(idPattern("rev")).optional(),
  }),
  async run(ctx, input) {
    const c = await loadContract(ctx);
    const to = input.to as ContractStatus;
    const reviewer = input.reviewerId
      ? (c.reviewers ?? []).find((r) => r.id === input.reviewerId)
      : undefined;
    if (input.reviewerId && !reviewer) throw notFound("Reviewer not found");
    // A draft may go straight to approved, but only when the approval rule says it is not required.
    let skippedApproval: string | null = null;
    if (c.status === "draft" && to === "approved") {
      const order = await getRecord<Order>(ctx, "order", c.orderId);
      const rule = order ? contractApproval(c, order) : { required: true, reasons: [] };
      if (rule.required)
        throw new ApiError(
          409,
          "approval_required",
          rule.reasons[0] ?? "This contract needs to go through review before it is approved.",
          { reasons: rule.reasons },
        );
      skippedApproval = "Approval not required for this contract";
    } else if (!canTransition(c.status, to)) {
      throw new ApiError(409, "invalid_transition", `Cannot move from ${c.status} to ${to}`, {
        allowed: nextStatuses(c.status),
      });
    }
    if (to === "approved") {
      // Approving a contract the approval rule flags is a deal desk decision, not an edit: it needs
      // `order:approve` (Sales Manager, System Administrator), whoever invited whom to review.
      if (c.status !== "draft") {
        const order = await getRecord<Order>(ctx, "order", c.orderId);
        const rule = order ? contractApproval(c, order) : { required: true, reasons: [] };
        if (rule.required) await need(ctx, "order:approve");
      }
      const pending = pendingChangeCount(parseDoc(c.doc));
      if (pending > 0) {
        throw new ApiError(
          409,
          "pending_changes",
          `Resolve all ${pending} tracked change${pending === 1 ? "" : "s"} before approving`,
          { pending },
        );
      }
    }
    const t = now();
    const by = reviewer?.name ?? "You";
    const next: Contract = {
      ...c,
      status: to,
      reviewers:
        reviewer && to === "approved"
          ? (c.reviewers ?? []).map((r) =>
              r.id === reviewer.id ? { ...r, status: "approved", approvedAt: t } : r,
            )
          : c.reviewers,
      history: appendStatus(c.history, { at: t, from: c.status, to, by }),
      audit: appendAudit(
        c.audit,
        auditEvent(
          "status_changed",
          `${c.status} to ${to}${skippedApproval ? ` (${skippedApproval})` : ""}`,
          by,
          t,
        ),
      ),
      rev: c.rev + 1,
      updatedAt: t,
    };
    await putRecord(ctx, "contract", next, false);
    return json(next);
  },
});

/** Whether this contract must be reviewed and approved before signing, and why. */
export const getContractApproval = defineEndpoint({
  name: "contracts.approval",
  method: "GET",
  path: "/api/v1/contracts/:id/approval",
  output: contractApprovalSchema,
  async run(ctx) {
    const c = await loadContract(ctx);
    const order = await getRecord<Order>(ctx, "order", c.orderId);
    if (!order) throw notFound("Order");
    return json(contractApproval(c, order));
  },
});

/**
 * Start a renewal quote from an active master contract: a new draft order for the same account with
 * one line per active term based asset, at its current quantity and configuration. An optional yearly
 * uplift applies to products that have one (the catalog cap still limits it). One open renewal at a time.
 */
export const startRenewal = defineEndpoint({
  name: "contracts.renew",
  method: "POST",
  path: "/api/v1/contracts/:id/renewal",
  output: orderSchema,
  input: z.strictObject({
    upliftAnnualBps: z.number().int().min(0).max(MAX_UPLIFT_BPS).optional(),
  }),
  run: (ctx, input) =>
    withLock(ctx, `contract:${ctx.params.id}`, async () => {
      const c = await loadContract(ctx);
      if (c.kind !== "master" || c.status !== "active")
        throw new ApiError(409, "not_renewable", "Only an active master contract can be renewed");
      if (c.renewedByContractId)
        throw new ApiError(409, "already_renewed", "This contract has already been renewed", {
          contractId: c.renewedByContractId,
        });
      const [orders, assets] = await Promise.all([
        listRecords<Order>(ctx, "order"),
        listRecords<Asset>(ctx, "asset"),
      ]);
      const open = orders.find((o) => o.renewsContractId === c.id && o.status === "draft");
      if (open)
        throw new ApiError(409, "renewal_in_progress", "A renewal quote is already open", {
          orderId: open.id,
        });
      const contractAssets = assets.filter((a) => a.contractId === c.id && a.termMonths > 0);
      const lines = renewalLines(contractAssets, input.upliftAnnualBps);
      if (!lines.length)
        throw new ApiError(
          422,
          "nothing_to_renew",
          "This contract has no active subscription or term based items to renew",
        );
      if (lines.length > MAX_LINES_PER_ORDER)
        throw new ApiError(409, "limit_reached", `At most ${MAX_LINES_PER_ORDER} lines per order`);
      const account = await getRecord<Account>(ctx, "account", c.accountId);
      if (!account) throw notFound("Account");
      const t = new Date().toISOString();
      // The new term starts the day the current one ends (ends are exclusive), so they never overlap.
      const ends = contractAssets.map((a) => a.termEnd).filter((d): d is string => Boolean(d));
      const startsOn = [todayIso(), ...ends].sort().at(-1)!;
      let order: Order = {
        id: newId("ord"),
        number: await nextNumber(ctx, SEQ.order),
        accountId: account.id,
        currency: contractAssets[0]!.currency,
        status: "draft",
        renewsContractId: c.id,
        // The renewal belongs to the contract's owner, whoever started it.
        ...(c.ownerId ? { ownerId: c.ownerId } : {}),
        startsOn,
        lines: [],
        rev: 1,
        createdAt: t,
        updatedAt: t,
      };
      const built = lines.map((l) => {
        const line = buildLine(order, account, l.input, t);
        if (!l.adjust) return line;
        const r = repriceLine(order, line, { adjust: l.adjust });
        if (!r.ok)
          throw new ApiError(422, "invalid_configuration", "A renewal line could not be priced", {
            errors: r.errors,
          });
        return r.line;
      });
      order = { ...order, lines: built };
      await putRecord(ctx, "order", order, true);
      return json(order, 201);
    }),
});

const MAX_REVIEWERS = 10;

/**
 * Invite a reviewer. In-app only: records the invite (and moves a draft into review); the client shows
 * an email preview and a shareable link. No email is ever sent, so this cannot be used to relay mail.
 */
export const inviteReviewer = defineEndpoint({
  name: "contracts.invite",
  method: "POST",
  path: "/api/v1/contracts/:id/invites",
  output: contract,
  input: z.strictObject({
    name: z.string().trim().min(2).max(80),
    email: z.string().trim().toLowerCase().email().max(120),
    message: z.string().trim().max(500).optional(),
  }),
  async run(ctx, input) {
    const c = await loadContract(ctx);
    if (c.status !== "draft" && c.status !== "in_review") {
      throw new ApiError(
        409,
        "invalid_transition",
        "Reviewers can only be invited before approval",
        {
          status: c.status,
        },
      );
    }
    const existing = c.reviewers ?? [];
    if (existing.length >= MAX_REVIEWERS) {
      throw new ApiError(409, "limit_reached", `At most ${MAX_REVIEWERS} reviewers per contract`);
    }
    if (existing.some((r) => r.email === input.email)) {
      throw new ApiError(409, "already_invited", "That email address is already invited");
    }
    const t = now();
    const reviewer: Reviewer = {
      id: newId("rev"),
      name: input.name,
      email: input.email,
      message: input.message ?? "",
      invitedAt: t,
      status: "invited",
    };
    const moving = c.status === "draft";
    const next: Contract = {
      ...c,
      status: "in_review",
      reviewers: [...existing, reviewer],
      history: moving
        ? appendStatus(c.history, { at: t, from: "draft", to: "in_review", by: "You" })
        : c.history,
      audit: appendAudit(
        c.audit,
        auditEvent("reviewer_invited", `Invited ${reviewer.name} (${reviewer.email})`, "You", t),
        ...(moving ? [auditEvent("status_changed", "draft to in_review", "You", t)] : []),
      ),
      rev: c.rev + 1,
      updatedAt: t,
    };
    await putRecord(ctx, "contract", next, false);
    return json(next, 201);
  },
});

/** Apply a tracked text edit server-side (the chatbot's "apply a text edit to the contract" tool). */
export const suggestEdit = defineEndpoint({
  name: "contracts.suggestEdit",
  method: "POST",
  path: "/api/v1/contracts/:id/suggestions",
  output: suggestion,
  input: z.strictObject({ find: z.string().min(1).max(500), replace: z.string().max(2000) }),
  async run(ctx, input) {
    const c = await loadContract(ctx);
    assertEditable(c);
    const who =
      ctx.source === "chatbot"
        ? { author: "Assistant", authorKind: "assistant" as const }
        : { author: "You", authorKind: "user" as const };
    const meta: ChangeMetaMap = { ...c.changeMeta };
    const result = suggestReplace(parseDoc(c.doc), input, changeIdGenerator(meta, who));
    if (!result.ok) {
      throw new ApiError(
        result.code === "ambiguous" ? 409 : 422,
        `edit_${result.code}`,
        result.message,
      );
    }
    const next = await commit(
      ctx,
      c,
      { doc: result.doc.toJSON() as Contract["doc"], changeMeta: meta },
      `Suggested edit by ${who.author}`,
      who.author,
      "suggestion",
    );
    return json({ contract: next, changeId: result.changeId }, 201);
  },
});

export const resolveContractChange = defineEndpoint({
  name: "contracts.resolveChange",
  method: "POST",
  path: "/api/v1/contracts/:id/changes/:changeId",
  output: contract,
  input: z.strictObject({ action: z.enum(["accept", "reject"]) }),
  async run(ctx, input) {
    const c = await loadContract(ctx);
    assertEditable(c);
    const resolved = resolveChange(parseDoc(c.doc), ctx.params.changeId!, input.action);
    if (!resolved) throw notFound("Change");
    const threads = { ...c.threads };
    delete threads[ctx.params.changeId!];
    const next = await commit(
      ctx,
      c,
      { doc: resolved.toJSON() as Contract["doc"], threads },
      `${input.action === "accept" ? "Accepted" : "Rejected"} a change`,
      "You",
      "change_resolved",
    );
    return json(next);
  },
});

export const getContractVersion = defineEndpoint({
  name: "contracts.getVersion",
  method: "GET",
  path: "/api/v1/contracts/:id/versions/:n",
  output: contractVersion,
  async run(ctx) {
    await loadContract(ctx);
    const v = await getRecord<ContractVersion>(
      ctx,
      "contractver",
      `${ctx.params.id}_v${Number(ctx.params.n)}`,
    );
    if (!v) throw notFound("Version");
    return json(v);
  },
});

/** Click to sign. Requires an approved contract; verifies the SHA-256 of the final content the signer saw. */
export const signContractEndpoint = defineEndpoint({
  name: "contracts.sign",
  method: "POST",
  path: "/api/v1/contracts/:id/sign",
  output: contract,
  input: z.strictObject({
    typedName: z.string().trim().min(2).max(80),
    consent: z.literal(true),
    documentHash: z.string().regex(/^[0-9a-f]{64}$/),
    mark: signatureMarkSchema.optional(),
  }),
  async run(ctx, input) {
    // Every signature on an order changes its asset ledger: one at a time, checked inside the lock.
    const { orderId } = await loadContract(ctx);
    return withLock(ctx, `order:${orderId}`, async () => {
      const c = await loadContract(ctx);
      if (c.status !== "approved") {
        throw new ApiError(
          409,
          "not_approved",
          c.status === "signed" || c.status === "active"
            ? "This contract is already signed"
            : "Only an approved contract can be signed",
          { status: c.status },
        );
      }
      const signed = await signContract(ctx, c, {
        name: input.typedName,
        documentHash: input.documentHash,
        mark: input.mark,
      });
      await fireContractSigned(ctx, signed);
      return json(signed);
    });
  },
});
