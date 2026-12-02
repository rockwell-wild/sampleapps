import "server-only";
import { generateAccountFields } from "@/lib/accounts/generate";
import type { Account } from "@/lib/accounts/schema";
import { createAssetsForOrder } from "@/lib/assets/service";
import type { HandlerCtx } from "@/lib/api/endpoint";
import { auditEvent, createContractRecord } from "@/lib/contracts/service";
import { generateContractDoc } from "@/lib/contracts/template";
import type { Contract } from "@/lib/contracts/types";
import { addMonths } from "@/lib/dates";
import { newId, putRecord, todayIso } from "@/lib/data/records";
import { hashDocument } from "@/lib/hash";
import { parseDoc } from "@/lib/editor/changes";
import type { Order, OrderLine } from "@/lib/orders/types";
import { getProduct } from "@/lib/catalog";
import { priceProductById } from "@/lib/pricing";
import { fictionalAuditBlock } from "@/lib/signing/audit";
import type { Selection } from "@/lib/rules";

const SAMPLE_LINES: Array<{
  productId: string;
  qty: number;
  termMonths: number;
  selection?: Selection;
}> = [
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

/**
 * Seeds a prior customer with a signed, active contract that started five months ago, so assets,
 * amendments and prorated pricing can be explored without any setup. Idempotent per session.
 */
export async function seedSampleHistory(ctx: HandlerCtx): Promise<{ accountId: string } | null> {
  const metaKey = `s:${ctx.sid}:meta`;
  if (await ctx.store.hget(metaKey, "seeded")) return null;
  await ctx.store.hset(metaKey, { seeded: "1" });

  const today = todayIso();
  const start = addMonths(today, -5);
  const created = `${start}T09:00:00.000Z`; // sorts before anything the visitor creates
  const signedAt = `${addMonths(start, 0)}T10:30:00.000Z`;

  const fields = {
    ...generateAccountFields(`prior:${ctx.sid}`),
    customerType: "existing" as const,
  };
  const account: Account = {
    id: newId("acc"),
    seed: `prior:${ctx.sid.slice(0, 6)}`,
    rev: 1,
    createdAt: created,
    updatedAt: created,
    ...fields,
  };
  await putRecord(ctx, "account", account, true);

  const lines: OrderLine[] = SAMPLE_LINES.map((l, i) => {
    const pricing = priceProductById(l.productId, account.currency, {
      qty: l.qty,
      termMonths: l.termMonths,
      selection: l.selection,
      customerType: "existing",
      asOf: start,
    });
    if (!pricing || !pricing.ok) throw new Error(`seed line ${l.productId} invalid`);
    const p = getProduct(l.productId)!;
    return {
      id: newId("ln"),
      productId: l.productId,
      productName: p.name,
      sku: p.sku,
      qty: pricing.qty,
      termMonths: pricing.termMonths,
      selection: pricing.selection,
      customerType: "existing",
      pricing,
      asOf: start,
      addedAt: `${start}T09:0${i}:00.000Z`,
    };
  });
  const order: Order = {
    id: newId("ord"),
    number: "ORD-0001",
    accountId: account.id,
    currency: account.currency,
    status: "draft",
    lines,
    rev: 1,
    createdAt: created,
    updatedAt: created,
  };
  await putRecord(ctx, "order", order, true);

  const contract = await createContractRecord(ctx, {
    kind: "master",
    number: "CTR-0001",
    orderId: order.id,
    accountId: account.id,
    doc: generateContractDoc({ account, order, effectiveDate: start }),
    effectiveDate: start,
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
  await putRecord(
    ctx,
    "order",
    {
      ...order,
      status: "active",
      contractId: contract.id,
      rev: 2,
      updatedAt: signedAt,
    } satisfies Order,
    false,
  );
  await putRecord(ctx, "contract", signed, false);
  return { accountId: account.id };
}
