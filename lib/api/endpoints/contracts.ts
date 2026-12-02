import "server-only";
import { z } from "zod";
import type { Account } from "@/lib/accounts/schema";
import { ApiError, conflict, notFound } from "@/lib/api/errors";
import { defineEndpoint, json, type HandlerCtx } from "@/lib/api/endpoint";
import { canTransition, isEditable, nextStatuses } from "@/lib/contracts/state";
import { generateContractDoc } from "@/lib/contracts/template";
import {
  MAX_DOC_BYTES,
  MAX_VERSIONS,
  type CommentThread,
  type Contract,
  type ContractStatus,
  type ContractVersion,
  type Reply,
} from "@/lib/contracts/types";
import { getRecord, listRecords, newId, putRecord, todayIso } from "@/lib/data/records";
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
  async run(ctx) {
    const data = (await listRecords<Contract>(ctx, "contract")).map(({ doc: _doc, ...rest }) => {
      void _doc;
      return rest;
    });
    return json({ data });
  },
});

export const getContract = defineEndpoint({
  name: "contracts.get",
  method: "GET",
  path: "/api/v1/contracts/:id",
  async run(ctx) {
    return json(await loadContract(ctx));
  },
});

/** Generate an MSA plus Order Form from the order. One contract per order. */
export const createContract = defineEndpoint({
  name: "contracts.create",
  method: "POST",
  path: "/api/v1/contracts",
  input: z.strictObject({ orderId: z.string().regex(/^ord_[a-z0-9]{8}$/) }),
  async run(ctx, input) {
    const order = await getRecord<Order>(ctx, "order", input.orderId);
    if (!order) throw notFound("Order");
    if (order.lines.length === 0)
      throw new ApiError(
        409,
        "order_empty",
        "Add at least one line to the order before generating a contract",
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

    const all = await listRecords<Contract>(ctx, "contract");
    const t = now();
    // Normalize through the schema so stored JSON matches what the editor serializes (default attrs filled in).
    const node = parseDoc(generateContractDoc({ account, order, effectiveDate: todayIso() }));
    const doc = node.toJSON() as Contract["doc"];
    const id = newId("ctr");
    const contract: Contract = {
      id,
      number: `CTR-${String(all.length + 1).padStart(4, "0")}`,
      orderId: order.id,
      accountId: account.id,
      kind: "master",
      status: "draft",
      doc,
      changeMeta: {},
      comments: {},
      threads: {},
      version: 1,
      versions: [
        {
          n: 1,
          createdAt: t,
          author: "System",
          note: "Generated from template",
          pendingChanges: 0,
          comments: 0,
        },
      ],
      history: [{ at: t, from: null, to: "draft", by: "System" }],
      rev: 1,
      createdAt: t,
      updatedAt: t,
    };
    await putRecord(
      ctx,
      "contractver",
      { id: `${id}_v1`, contractId: id, n: 1, doc, createdAt: t } satisfies ContractVersion,
      true,
    );
    await putRecord(ctx, "contract", contract, true);
    return json(contract, 201);
  },
});

/** Save the editor's current state as a new version. */
export const saveDocument = defineEndpoint({
  name: "contracts.saveDocument",
  method: "PUT",
  path: "/api/v1/contracts/:id/document",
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
    if (input.rev !== c.rev)
      throw conflict("This contract was changed elsewhere. Reload and try again.");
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
  input: z.strictObject({ to: z.enum(["draft", "in_review", "approved"]) }),
  async run(ctx, input) {
    const c = await loadContract(ctx);
    const to = input.to as ContractStatus;
    if (!canTransition(c.status, to)) {
      throw new ApiError(409, "invalid_transition", `Cannot move from ${c.status} to ${to}`, {
        allowed: nextStatuses(c.status),
      });
    }
    if (to === "approved") {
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
    const next: Contract = {
      ...c,
      status: to,
      history: [...c.history, { at: t, from: c.status, to, by: "You" }],
      rev: c.rev + 1,
      updatedAt: t,
    };
    await putRecord(ctx, "contract", next, false);
    return json(next);
  },
});

/** Apply a tracked text edit server-side (the chatbot's "apply a text edit to the contract" tool). */
export const suggestEdit = defineEndpoint({
  name: "contracts.suggestEdit",
  method: "POST",
  path: "/api/v1/contracts/:id/suggestions",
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
    );
    return json({ contract: next, changeId: result.changeId }, 201);
  },
});

export const resolveContractChange = defineEndpoint({
  name: "contracts.resolveChange",
  method: "POST",
  path: "/api/v1/contracts/:id/changes/:changeId",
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
    );
    return json(next);
  },
});

export const getContractVersion = defineEndpoint({
  name: "contracts.getVersion",
  method: "GET",
  path: "/api/v1/contracts/:id/versions/:n",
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
