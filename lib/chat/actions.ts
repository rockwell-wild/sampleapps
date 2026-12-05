import "server-only";
import {
  createAmendment,
  createAmendmentContract,
  patchAmendment,
} from "@/lib/api/endpoints/amendments";
import { getContract, inviteReviewer, signContractEndpoint } from "@/lib/api/endpoints/contracts";
import { editOrderLinesBatch } from "@/lib/api/endpoints/orders";
import { planDiscount } from "@/lib/orders/discount-plan";
import type { Order } from "@/lib/orders/types";
import type { Amendment, AmendmentOp } from "@/lib/amendments/types";
import type { Contract } from "@/lib/contracts/types";
import { getRecord, listRecords } from "@/lib/data/records";
import { parseDoc } from "@/lib/editor/changes";
import { hashDocument } from "@/lib/hash";
import { amendmentCard, contractCard, orderCard } from "./summarize";
import { hctx, isError, runEndpoint, type RunCtx } from "./run";
import type { PendingAction } from "./history";
import type { ChatCard } from "./types";

export type ActionResult =
  { ok: true; card: ChatCard } | { ok: false; error: { code: string; message: string } };

const fail = (code: string, message: string): ActionResult => ({
  ok: false,
  error: { code, message },
});

async function loadContract(rc: RunCtx, id: string): Promise<Contract | null> {
  return getRecord<Contract>({ ...hctx(rc), source: "chatbot" }, "contract", id);
}

/** Hash of the document exactly as the signer is shown it. */
export async function currentDocHash(rc: RunCtx, contractId: string): Promise<string | null> {
  const c = await loadContract(rc, contractId);
  return c ? hashDocument(parseDoc(c.doc).toJSON()) : null;
}

export interface Blocker {
  code: string;
  message: string;
}

/**
 * Checked before a confirmation runs. A blocker leaves the action pending, so the visitor can fix the
 * cause and press Confirm again, instead of burning the confirmation on a known refusal.
 *
 * Discount on an order that already has a contract: pricing is locked once a contract exists
 * (`assertDraft`), so a contract always shows the price it was generated from. Rather than reprice under
 * it and mark it stale, confirmation waits until the visitor discards the unsigned contract. That keeps
 * the invariant "a contract matches its order" true at every moment, with no stale state to sign by
 * mistake. A signed contract cannot be discarded: that is a plain failure, handled by the endpoint.
 */
export async function blockerFor(rc: RunCtx, a: PendingAction): Promise<Blocker | null> {
  if (a.kind !== "adjust_pricing") return null;
  const orderId = String(a.args.orderId);
  const contract = (
    await listRecords<Contract>({ ...hctx(rc), source: "chatbot" }, "contract")
  ).find((c) => c.orderId === orderId && c.status !== "signed" && c.status !== "active");
  if (!contract) return null;
  return {
    code: "contract_exists",
    message: `${contract.number} was generated on the current price. Delete that unsigned contract (it goes to the recycle bin), then confirm the discount again and generate a new contract.`,
  };
}

/**
 * Runs a confirmed action through the same handlers the UI uses. Called only from the confirmation
 * endpoint, i.e. after the user clicked Confirm. The model never reaches this code.
 */
export async function executePending(rc: RunCtx, a: PendingAction): Promise<ActionResult> {
  if (a.kind === "sign") {
    const contractId = String(a.args.contractId);
    const hash = await currentDocHash(rc, contractId);
    if (!hash) return fail("not_found", "The contract no longer exists.");
    if (hash !== a.docHash)
      return fail(
        "hash_mismatch",
        "The document changed after you were asked to confirm. Ask the assistant to start the signature again.",
      );
    const r = await runEndpoint(
      rc,
      signContractEndpoint,
      { typedName: a.args.typedName, consent: true, documentHash: hash },
      { id: contractId },
    );
    if (isError(r)) return fail(r.body.error.code, r.body.error.message);
    return { ok: true, card: contractCard(r.body as Contract) };
  }

  if (a.kind === "invite_reviewer") {
    const contractId = String(a.args.contractId);
    const r = await runEndpoint(
      rc,
      inviteReviewer,
      { name: a.args.name, email: a.args.email, message: a.args.message },
      { id: contractId },
    );
    if (isError(r)) return fail(r.body.error.code, r.body.error.message);
    const c = await loadContract(rc, contractId);
    return c
      ? { ok: true, card: contractCard(c) }
      : fail("not_found", "The contract no longer exists.");
  }

  if (a.kind === "adjust_pricing") {
    const orderId = String(a.args.orderId);
    const order = await getRecord<Order>({ ...hctx(rc), source: "chatbot" }, "order", orderId);
    if (!order) return fail("not_found", "The order no longer exists.");
    const plan = planDiscount(
      order,
      Number(a.args.discountBps),
      a.args.match as string | undefined,
      a.args.reason as string | undefined,
    );
    if (!plan.edits.length || plan.invalid.length)
      return fail("invalid_adjustment", "The discount no longer applies to this order.");
    const r = await runEndpoint(rc, editOrderLinesBatch, { edits: plan.edits }, { id: orderId });
    if (isError(r)) return fail(r.body.error.code, r.body.error.message);
    const after = await getRecord<Order>({ ...hctx(rc), source: "chatbot" }, "order", orderId);
    return after
      ? { ok: true, card: orderCard(after) }
      : fail("not_found", "The order no longer exists.");
  }

  if (a.kind === "amend_terms") {
    const r = await runEndpoint(
      rc,
      createAmendment,
      { mode: "terms" },
      { id: String(a.args.contractId) },
    );
    if (isError(r)) return fail(r.body.error.code, r.body.error.message);
    const am = r.body as Amendment;
    const own = am.contractId ? await loadContract(rc, am.contractId) : null;
    return { ok: true, card: own ? contractCard(own) : amendmentCard(am) };
  }

  // amend_lines: create the amendment, set the changes (the server prices them), generate its document
  const contractId = String(a.args.contractId);
  const created = await runEndpoint(
    rc,
    createAmendment,
    { mode: "lines", effectiveDate: a.args.effectiveDate },
    { id: contractId },
  );
  if (isError(created)) return fail(created.body.error.code, created.body.error.message);
  const am = created.body as Amendment;
  const patched = await runEndpoint(
    rc,
    patchAmendment,
    { ops: a.args.ops as AmendmentOp[], effectiveDate: a.args.effectiveDate },
    { id: am.id },
  );
  if (isError(patched)) return fail(patched.body.error.code, patched.body.error.message);
  const gen = await runEndpoint(rc, createAmendmentContract, undefined, { id: am.id });
  if (isError(gen)) return fail(gen.body.error.code, gen.body.error.message);
  const out = gen.body as { amendment: Amendment; contract: Contract };
  return {
    ok: true,
    card: {
      ...contractCard(out.contract),
      subtitle: `${out.amendment.number}: amendment document`,
      facts: [
        ...(contractCard(out.contract).facts ?? []),
        ...(amendmentCard(out.amendment).facts ?? []),
      ],
    },
  };
}

export { getContract };
