import "server-only";
import type { Order } from "@/lib/orders/types";
import { withLock } from "@/lib/data/lock";
import { z } from "zod";
import type { Account } from "@/lib/accounts/schema";
import { computeDelta, effectiveDateError } from "@/lib/amendments/engine";
import { generateAmendmentDoc } from "@/lib/amendments/doc";
import { ledgerForOrder } from "@/lib/amendments/service";
import { MAX_OPS, type Amendment, type AmendmentOp } from "@/lib/amendments/types";
import { ApiError, notFound } from "@/lib/api/errors";
import { defineEndpoint, json, type HandlerCtx } from "@/lib/api/endpoint";
import { amendment, amendmentContract, amendmentPage } from "@/lib/api/responses/work";
import { createContractRecord } from "@/lib/contracts/service";
import type { Contract } from "@/lib/contracts/types";
import { isIsoDate } from "@/lib/dates";
import {
  getRecord,
  listRecords,
  newId,
  putRecord,
  todayIso,
  expectRev,
  revField,
} from "@/lib/data/records";
import { selectionSchema } from "./schemas";
import { idPattern } from "@/lib/ids";
import { SEQ, amendmentContractSeq, nextNumber } from "@/lib/data/sequence";
import { paginate, pageParams } from "@/lib/data/page";

const now = () => new Date().toISOString();
const iso = z.string().refine(isIsoDate, "Use a valid date (YYYY-MM-DD)");
const assetId = z.string().regex(idPattern("ast"));

export const opSchema = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("add"),
    productId: z.string().regex(/^[a-z0-9_-]{1,40}$/),
    qty: z.number().int().min(1).max(100_000),
    termMonths: z.number().int().min(0).max(120),
    selection: selectionSchema.optional(),
    coTerm: z.boolean(),
  }),
  z.strictObject({ op: z.literal("remove"), assetId }),
  z.strictObject({
    op: z.literal("changeQty"),
    assetId,
    qty: z.number().int().min(1).max(100_000),
  }),
  z.strictObject({ op: z.literal("upgrade"), assetId, selection: selectionSchema }),
]);

async function loadAmendment(ctx: HandlerCtx): Promise<Amendment> {
  const a = await getRecord<Amendment>(ctx, "amendment", ctx.params.id!);
  if (!a) throw notFound("Amendment");
  return a;
}

async function priceOps(ctx: HandlerCtx, a: Amendment, ops: AmendmentOp[], effectiveDate: string) {
  const account = await getRecord<Account>(ctx, "account", a.accountId);
  if (!account) throw notFound("Account");
  const assets = await ledgerForOrder(ctx, a.orderId);
  // The order keeps the currency it was sold in, even if the account's currency changed since.
  const currency = (await getRecord<Order>(ctx, "order", a.orderId))?.currency ?? account.currency;
  const r = computeDelta({
    assets,
    ops,
    effectiveDate,
    currency,
    customerType: account.customerType,
  });
  if (!r.ok)
    throw new ApiError(422, "invalid_amendment", "The changes are not valid", { errors: r.errors });
  return { delta: r.delta, account };
}

export const listAmendments = defineEndpoint({
  name: "amendments.list",
  method: "GET",
  path: "/api/v1/amendments",
  output: amendmentPage,
  input: z.strictObject(pageParams),
  async run(ctx, input) {
    return json(paginate(await listRecords<Amendment>(ctx, "amendment"), input));
  },
});

export const getAmendment = defineEndpoint({
  name: "amendments.get",
  method: "GET",
  path: "/api/v1/amendments/:id",
  output: amendment,
  async run(ctx) {
    return json(await loadAmendment(ctx));
  },
});

/** Start an amendment on an active contract: edit the terms (redline vs signed) or change the line items. */
export const createAmendment = defineEndpoint({
  name: "amendments.create",
  method: "POST",
  path: "/api/v1/contracts/:id/amendments",
  output: amendment,
  input: z.strictObject({ mode: z.enum(["terms", "lines"]), effectiveDate: iso.optional() }),
  run: (ctx, input) =>
    withLock(ctx, `contract:${ctx.params.id}`, async () => {
      const parent = await getRecord<Contract>(ctx, "contract", ctx.params.id!);
      if (!parent) throw notFound("Contract");
      if (parent.kind !== "master" || parent.status !== "active") {
        throw new ApiError(409, "not_amendable", "Only an active (signed) contract can be amended");
      }
      const existing = await listRecords<Amendment>(ctx, "amendment");
      const open = existing.find((a) => a.parentContractId === parent.id && a.status === "draft");
      if (open)
        throw new ApiError(
          409,
          "amendment_in_progress",
          "Finish or sign the open amendment first",
          {
            amendmentId: open.id,
            contractId: open.contractId,
          },
        );
      const t = now();
      const effectiveDate = input.effectiveDate ?? todayIso();
      const dateError = effectiveDateError(
        await ledgerForOrder(ctx, parent.orderId),
        effectiveDate,
      );
      if (dateError)
        throw new ApiError(422, "invalid_amendment", dateError, { errors: [dateError] });
      const amendment: Amendment = {
        id: newId("amd"),
        number: await nextNumber(ctx, SEQ.amendment),
        mode: input.mode,
        status: "draft",
        parentContractId: parent.id,
        contractId: null,
        accountId: parent.accountId,
        orderId: parent.orderId,
        effectiveDate,
        ops: [],
        delta: null,
        rev: 1,
        createdAt: t,
        updatedAt: t,
        appliedAt: null,
      };
      if (input.mode === "terms") {
        // The amendment contract starts as an exact copy of the signed document, so every edit is a redline against it.
        const c = await createContractRecord(ctx, {
          kind: "amendment",
          number: await nextNumber(ctx, amendmentContractSeq(parent)),
          orderId: parent.orderId,
          accountId: parent.accountId,
          doc: parent.doc,
          effectiveDate,
          parentContractId: parent.id,
          amendmentId: amendment.id,
          ownerId: parent.ownerId,
          note: `Copied from signed ${parent.number} for terms amendment`,
        });
        amendment.contractId = c.id;
      }
      await putRecord(ctx, "amendment", amendment, true);
      return json(amendment, 201);
    }),
});

/** Set the line-item changes and effective date. The server recomputes the prorated delta. */
export const patchAmendment = defineEndpoint({
  name: "amendments.patch",
  method: "PATCH",
  path: "/api/v1/amendments/:id",
  output: amendment,
  input: z.strictObject({
    effectiveDate: iso.optional(),
    ops: z.array(opSchema).max(MAX_OPS).optional(),
    rev: revField,
  }),
  async run(ctx, input) {
    const a = await loadAmendment(ctx);
    if (a.mode !== "lines")
      throw new ApiError(409, "not_lines_mode", "Only line-item amendments have changes to edit");
    if (a.contractId)
      throw new ApiError(
        409,
        "locked",
        "The amendment contract has been created; edit its document instead",
      );
    expectRev(ctx, "amendment", a, input.rev);
    const ops = (input.ops ?? a.ops) as AmendmentOp[];
    const effectiveDate = input.effectiveDate ?? a.effectiveDate;
    const { delta } = await priceOps(ctx, a, ops, effectiveDate);
    const next: Amendment = { ...a, ops, effectiveDate, delta, rev: a.rev + 1, updatedAt: now() };
    await putRecord(ctx, "amendment", next, false);
    return json(next);
  },
});

/** Freeze the changes into an amendment document that goes through review and signature. */
export const createAmendmentContract = defineEndpoint({
  name: "amendments.createContract",
  method: "POST",
  path: "/api/v1/amendments/:id/contract",
  output: amendmentContract,
  run: (ctx) =>
    withLock(ctx, `amendment:${ctx.params.id}`, async () => {
      const a = await loadAmendment(ctx);
      if (a.mode !== "lines")
        throw new ApiError(409, "not_lines_mode", "Terms amendments already have a contract");
      if (a.contractId)
        throw new ApiError(409, "contract_exists", "The amendment contract already exists", {
          contractId: a.contractId,
        });
      if (a.ops.length === 0)
        throw new ApiError(409, "no_changes", "Add at least one change first");
      const { delta, account } = await priceOps(ctx, a, a.ops, a.effectiveDate);
      const parent = await getRecord<Contract>(ctx, "contract", a.parentContractId);
      if (!parent) throw notFound("Contract");
      const doc = generateAmendmentDoc({ account, parent, amendment: a, delta });
      const c = await createContractRecord(ctx, {
        kind: "amendment",
        number: await nextNumber(ctx, amendmentContractSeq(parent)),
        orderId: parent.orderId,
        accountId: parent.accountId,
        doc,
        effectiveDate: a.effectiveDate,
        parentContractId: parent.id,
        amendmentId: a.id,
        ownerId: parent.ownerId,
        note: `Generated from ${a.number} line changes`,
      });
      const next: Amendment = { ...a, delta, contractId: c.id, rev: a.rev + 1, updatedAt: now() };
      await putRecord(ctx, "amendment", next, false);
      return json({ amendment: next, contract: c }, 201);
    }),
});
