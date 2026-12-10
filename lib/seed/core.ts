import "server-only";
import { generateAccountFields } from "@/lib/accounts/generate";
import type { Account } from "@/lib/accounts/schema";
import { createAssetsForOrder } from "@/lib/assets/service";
import type { HandlerCtx } from "@/lib/api/endpoint";
import { auditEvent, createContractRecord } from "@/lib/contracts/service";
import { generateContractDoc } from "@/lib/contracts/template";
import type { Contract } from "@/lib/contracts/types";
import { newId, putRecord } from "@/lib/data/records";
import { hashDocument } from "@/lib/hash";
import { parseDoc } from "@/lib/editor/changes";
import type { Order, OrderLine } from "@/lib/orders/types";
import { getProduct } from "@/lib/catalog";
import { priceProductById } from "@/lib/pricing";
import { fictionalAuditBlock } from "@/lib/signing/audit";
import type { Selection } from "@/lib/rules";
import type {} from "@/lib/tasks/types";
import { SEQ, nextNumber } from "@/lib/data/sequence";

export interface LineSpec {
  productId: string;
  qty: number;
  termMonths: number;
  selection?: Selection;
  /** A negotiated discount in basis points, recorded as deal terms. */
  discountBps?: number;
}

export const SAMPLE_LINES: LineSpec[] = [
  {
    productId: "fernvale-platform",
    qty: 80,
    termMonths: 24,
    selection: { edition: "pro", modules: ["analytics", "sso"], users: "m", support: "premium" },
  },
  { productId: "pinecrest-analytics", qty: 120, termMonths: 12 },
  { productId: "tidewell-vault", qty: 5, termMonths: 36 },
  { productId: "gateway-hub", qty: 4, termMonths: 0 },
];

/** Create an account dated at `start`, so it sorts before anything the visitor creates. */
export async function createAccount(
  ctx: HandlerCtx,
  seed: string,
  fields: ReturnType<typeof generateAccountFields>,
  start: string,
): Promise<Account> {
  const created = `${start}T09:00:00.000Z`;
  const account: Account = {
    id: newId("acc"),
    seed,
    rev: 1,
    createdAt: created,
    updatedAt: created,
    ...fields,
  };
  await putRecord(ctx, "account", account, true);
  return account;
}

/** Price specs into stored lines as of `start`. Throws on an invalid spec so a bad seed fails loudly in tests. */
export function seedLines(account: Account, specs: LineSpec[], start: string): OrderLine[] {
  return specs.map((l, i) => {
    const pricing = priceProductById(l.productId, account.currency, {
      qty: l.qty,
      termMonths: l.termMonths,
      selection: l.selection,
      customerType: account.customerType,
      asOf: start,
      ...(l.discountBps
        ? { adjust: { discountBps: l.discountBps, discountReason: "Negotiated at signing" } }
        : {}),
    });
    if (!pricing || !pricing.ok) throw new Error(`seed line ${l.productId} invalid`);
    const { evaluation: _evaluation, ...stored } = pricing;
    void _evaluation;
    const p = getProduct(l.productId)!;
    return {
      id: newId("ln"),
      productId: l.productId,
      productName: p.name,
      sku: p.sku,
      qty: pricing.qty,
      termMonths: pricing.termMonths,
      selection: pricing.selection,
      customerType: account.customerType,
      pricing: stored,
      ...(l.discountBps
        ? { adjust: { discountBps: l.discountBps, discountReason: "Negotiated at signing" } }
        : {}),
      asOf: start,
      addedAt: `${start}T09:${String(i % 60).padStart(2, "0")}:00.000Z`,
    };
  });
}

/** An order with a generated contract, signed and active, with its assets provisioned. All dated at `start`. */
export async function seedSignedOrder(
  ctx: HandlerCtx,
  account: Account,
  specs: LineSpec[],
  start: string,
  numbers: { order: string; contract: string },
): Promise<Order> {
  const created = `${start}T09:00:00.000Z`;
  const signedAt = `${start}T10:30:00.000Z`;
  const order: Order = {
    id: newId("ord"),
    number: numbers.order,
    accountId: account.id,
    currency: account.currency,
    status: "draft",
    lines: seedLines(account, specs, start),
    rev: 1,
    createdAt: created,
    updatedAt: created,
  };
  await putRecord(ctx, "order", order, true);

  const contract = await createContractRecord(ctx, {
    kind: "master",
    number: numbers.contract,
    orderId: order.id,
    accountId: account.id,
    doc: generateContractDoc({ account, order, effectiveDate: start }),
    effectiveDate: start,
    orderRev: order.rev,
    note: "Generated from template",
    createdAt: created,
  });

  const hash = await hashDocument(parseDoc(contract.doc).toJSON());
  const block = fictionalAuditBlock(contract.id);
  const name = account.billingContact.name;
  const signed: Contract = {
    ...contract,
    status: "active",
    signature: {
      name,
      signedAt,
      consent: true,
      documentHash: hash,
      ipAddress: block.ipAddress,
      userAgent: block.userAgent,
    },
    history: [
      ...contract.history,
      { at: signedAt, from: "draft", to: "in_review", by: "You" },
      { at: signedAt, from: "in_review", to: "approved", by: "You" },
      { at: signedAt, from: "approved", to: "signed", by: name },
      { at: signedAt, from: "signed", to: "active", by: "System" },
    ],
    audit: [
      ...contract.audit,
      auditEvent("status_changed", "draft to in_review", "You", signedAt),
      auditEvent("status_changed", "in_review to approved", "You", signedAt),
      auditEvent(
        "signed",
        `Signed by ${name}. Document hash ${hash.slice(0, 16)}…`,
        name,
        signedAt,
      ),
      auditEvent("activated", "Order activated and assets created", "System", signedAt),
    ],
    rev: 2,
    updatedAt: signedAt,
  };
  await createAssetsForOrder(ctx, order, signed, start);
  const active: Order = {
    ...order,
    status: "active",
    contractId: contract.id,
    rev: 2,
    updatedAt: signedAt,
  };
  await putRecord(ctx, "order", active, false);
  await putRecord(ctx, "contract", signed, false);
  return active;
}

export const pad = (n: number) => String(n).padStart(4, "0");

/** The next order and contract numbers, for an example deal that is signed. */
export async function dealNumbers(ctx: HandlerCtx): Promise<{ order: string; contract: string }> {
  return { order: await nextNumber(ctx, SEQ.order), contract: await nextNumber(ctx, SEQ.contract) };
}
