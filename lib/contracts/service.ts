import "server-only";
import type { SignatureMark } from "@/lib/contracts/signature-mark";
import { ApiError } from "@/lib/api/errors";
import type { HandlerCtx } from "@/lib/api/endpoint";
import { createAssetsForOrder } from "@/lib/assets/service";
import { applyAmendment } from "@/lib/amendments/service";
import type { Amendment } from "@/lib/amendments/types";
import { getRecord, listRecords, newId, putRecord } from "@/lib/data/records";
import { parseDoc, pendingChangeCount } from "@/lib/editor/changes";
import type { PMJson } from "@/lib/editor/schema";
import { hashDocument } from "@/lib/hash";
import type { Order } from "@/lib/orders/types";
import { fictionalAuditBlock } from "@/lib/signing/audit";
import { appendAudit, appendStatus } from "./trail";
import type { AuditEvent, Contract, ContractVersion } from "./types";

export const nowIso = () => new Date().toISOString();

export const auditEvent = (
  type: AuditEvent["type"],
  detail: string,
  actor = "You",
  at = nowIso(),
): AuditEvent => ({ at, type, detail, actor });

export interface NewContractArgs {
  kind: Contract["kind"];
  number: string;
  orderId: string;
  accountId: string;
  doc: PMJson;
  effectiveDate: string;
  parentContractId?: string | null;
  amendmentId?: string | null;
  /** Amendment contracts belong to the owner of the contract they amend. */
  ownerId?: string;
  /** Master contracts: the order's rev the document was generated from. */
  orderRev?: number;
  note: string;
  createdAt?: string;
}

/** Create a draft contract with its version-1 snapshot. */
export async function createContractRecord(ctx: HandlerCtx, a: NewContractArgs): Promise<Contract> {
  const t = a.createdAt ?? nowIso();
  const node = parseDoc(a.doc);
  const doc = node.toJSON() as PMJson; // normalized so stored JSON matches what the editor serializes
  const id = newId("ctr");
  const contract: Contract = {
    ...(a.ownerId ? { ownerId: a.ownerId } : {}),
    id,
    number: a.number,
    orderId: a.orderId,
    accountId: a.accountId,
    kind: a.kind,
    effectiveDate: a.effectiveDate,
    parentContractId: a.parentContractId ?? null,
    amendmentId: a.amendmentId ?? null,
    ...(a.orderRev !== undefined ? { orderRev: a.orderRev } : {}),
    signature: null,
    audit: [auditEvent("created", a.note, "System", t)],
    status: "draft",
    doc,
    changeMeta: {},
    comments: {},
    threads: {},
    version: 1,
    versions: [
      { n: 1, createdAt: t, author: "System", note: a.note, pendingChanges: 0, comments: 0 },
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
  return contract;
}

/**
 * Why a master contract no longer matches its order, or null when it still does. The order must be
 * the draft the contract was generated from, unchanged since, with no other live master contract.
 */
export async function orderMismatch(
  ctx: HandlerCtx,
  c: Contract,
  order: Order,
): Promise<string | null> {
  if (order.status !== "draft" || order.contractId)
    return "This order already has a signed contract.";
  const other = (await listRecords<Contract>(ctx, "contract")).find(
    (o) => o.orderId === order.id && o.kind === "master" && o.id !== c.id,
  );
  if (other) return `This order already has another contract, ${other.number}.`;
  if (c.orderRev !== undefined && c.orderRev !== order.rev)
    return "The order changed after this contract was generated, so the document no longer shows the deal. Delete this contract and generate a new one from the order.";
  return null;
}

/**
 * Sign an approved contract. Verifies the hash the signer saw, records the audit block, activates the
 * contract and applies its effects: a master contract activates its order and creates assets;
 * an amendment contract applies the amendment to the asset ledger.
 * Writes are sequential (not transactional); the contract record is written last.
 */
export async function signContract(
  ctx: HandlerCtx,
  c: Contract,
  args: { name: string; documentHash: string; mark?: SignatureMark },
): Promise<Contract> {
  const node = parseDoc(c.doc);
  const pending = pendingChangeCount(node);
  if (pending > 0)
    throw new ApiError(
      409,
      "pending_changes",
      `Resolve all ${pending} tracked change${pending === 1 ? "" : "s"} before signing`,
      { pending },
    );
  const documentHash = await hashDocument(node.toJSON());
  if (documentHash !== args.documentHash) {
    throw new ApiError(
      409,
      "hash_mismatch",
      "The document changed after you reviewed it. Reload and review it again.",
    );
  }
  const t = nowIso();
  const block = fictionalAuditBlock(c.id);

  if (c.kind === "master") {
    const order = await getRecord<Order>(ctx, "order", c.orderId);
    if (!order) throw new ApiError(404, "not_found", "Order not found");
    const mismatch = await orderMismatch(ctx, c, order);
    if (mismatch) throw new ApiError(409, "order_changed", mismatch);
    await createAssetsForOrder(ctx, order, c, c.effectiveDate);
    // Signing a renewal closes the contract it renews to further renewals.
    const renewed = order.renewsContractId
      ? await getRecord<Contract>(ctx, "contract", order.renewsContractId)
      : null;
    if (renewed && !renewed.renewedByContractId)
      await putRecord(
        ctx,
        "contract",
        {
          ...renewed,
          renewedByContractId: c.id,
          audit: appendAudit(
            renewed.audit,
            auditEvent("renewed", `Renewed by ${c.number} from ${c.effectiveDate}`, "System", t),
          ),
          rev: renewed.rev + 1,
          updatedAt: t,
        } satisfies Contract,
        false,
      );
    await putRecord(
      ctx,
      "order",
      {
        ...order,
        status: "active",
        contractId: c.id,
        rev: order.rev + 1,
        updatedAt: t,
      } satisfies Order,
      false,
    );
  } else {
    const amendment = c.amendmentId
      ? await getRecord<Amendment>(ctx, "amendment", c.amendmentId)
      : null;
    if (!amendment) throw new ApiError(404, "not_found", "Amendment not found");
    await applyAmendment(ctx, amendment, c);
  }

  const next: Contract = {
    ...c,
    status: "active",
    signature: {
      name: args.name,
      signedAt: t,
      consent: true,
      documentHash,
      ipAddress: block.ipAddress,
      userAgent: block.userAgent,
      mark: args.mark ?? { kind: "typed" },
      ...(args.mark?.kind === "drawn" ? { markHash: await hashDocument(args.mark) } : {}),
    },
    history: appendStatus(
      c.history,
      { at: t, from: c.status, to: "signed", by: args.name },
      { at: t, from: "signed", to: "active", by: "System" },
    ),
    audit: appendAudit(
      c.audit,
      auditEvent(
        "signed",
        `Signed by ${args.name} (${args.mark?.kind === "drawn" ? "drawn signature" : "typed name"}). Document hash ${documentHash.slice(0, 16)}…`,
        args.name,
        t,
      ),
      auditEvent(
        "activated",
        c.kind === "master"
          ? "Order activated and assets created"
          : "Amendment applied to the asset ledger",
        "System",
        t,
      ),
    ),
    rev: c.rev + 1,
    updatedAt: t,
  };
  await putRecord(ctx, "contract", next, false);
  return next;
}

export async function contractCount(ctx: HandlerCtx): Promise<number> {
  return (await listRecords<Contract>(ctx, "contract")).length;
}
