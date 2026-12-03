import "server-only";
import { generateAccountFields } from "@/lib/accounts/generate";
import type { Account } from "@/lib/accounts/schema";
import { createAssetsForOrder } from "@/lib/assets/service";
import type { HandlerCtx } from "@/lib/api/endpoint";
import { auditEvent, createContractRecord } from "@/lib/contracts/service";
import { generateContractDoc } from "@/lib/contracts/template";
import type { Contract } from "@/lib/contracts/types";
import { addMonths } from "@/lib/dates";
import { listRecords, newId, putRecord, todayIso } from "@/lib/data/records";
import { hashDocument } from "@/lib/hash";
import { parseDoc } from "@/lib/editor/changes";
import type { Note } from "@/lib/notes/types";
import { buildLine } from "@/lib/orders/lines";
import { sampleLines } from "@/lib/orders/sample-lines";
import type { Order, OrderLine } from "@/lib/orders/types";
import { getProduct } from "@/lib/catalog";
import { priceProductById } from "@/lib/pricing";
import { fictionalAuditBlock } from "@/lib/signing/audit";
import type { Selection } from "@/lib/rules";
import type { ManualTask } from "@/lib/tasks/types";

export interface LineSpec {
  productId: string;
  qty: number;
  termMonths: number;
  selection?: Selection;
}

const SAMPLE_LINES: LineSpec[] = [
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
async function createAccount(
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
function seedLines(account: Account, specs: LineSpec[], start: string): OrderLine[] {
  return specs.map((l, i) => {
    const pricing = priceProductById(l.productId, account.currency, {
      qty: l.qty,
      termMonths: l.termMonths,
      selection: l.selection,
      customerType: account.customerType,
      asOf: start,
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
      asOf: start,
      addedAt: `${start}T09:${String(i % 60).padStart(2, "0")}:00.000Z`,
    };
  });
}

/** An order with a generated contract, signed and active, with its assets provisioned. All dated at `start`. */
async function seedSignedOrder(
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

const pad = (n: number) => String(n).padStart(4, "0");

/**
 * Seeds a prior customer with a signed, active contract that started five months ago, so assets,
 * amendments and prorated pricing can be explored without any setup. Idempotent per session.
 */
export async function seedSampleHistory(ctx: HandlerCtx): Promise<{ accountId: string } | null> {
  const metaKey = `s:${ctx.sid}:meta`;
  if (await ctx.store.hget(metaKey, "seeded")) return null;
  await ctx.store.hset(metaKey, { seeded: "1" });

  const start = addMonths(todayIso(), -5);
  const account = await createAccount(
    ctx,
    `prior:${ctx.sid.slice(0, 6)}`,
    { ...generateAccountFields(`prior:${ctx.sid}`), customerType: "existing" as const },
    start,
  );
  await seedSignedOrder(ctx, account, SAMPLE_LINES, start, {
    order: "ORD-0001",
    contract: "CTR-0001",
  });
  return { accountId: account.id };
}

export type SampleKind = "portfolio" | "large-order";

/**
 * A multi-currency book of business: customers in Japan (JPY, no minor units), Germany (EUR) and the UK
 * (GBP), each with a signed active contract and assets, one renewal due soon, plus a US prospect with a
 * draft order and no contract. Adds a note and a task so the timeline and task list have content.
 */
async function seedPortfolio(
  ctx: HandlerCtx,
): Promise<{ accountIds: string[]; orderIds: string[] }> {
  const today = todayIso();
  let orders = (await listRecords<Order>(ctx, "order")).length;
  let contracts = (await listRecords<Contract>(ctx, "contract")).length;
  const next = () => ({ order: `ORD-${pad(++orders)}`, contract: `CTR-${pad(++contracts)}` });
  const accountIds: string[] = [];
  const orderIds: string[] = [];

  const customers: Array<{
    country: "JP" | "DE" | "GB";
    name: string;
    monthsAgo: number;
    lines: LineSpec[];
  }> = [
    {
      country: "JP",
      name: "Asahigaoka Kogyo KK",
      monthsAgo: 10,
      lines: [
        { productId: "pinecrest-analytics", qty: 300, termMonths: 12 },
        { productId: "edge-sensor-kit", qty: 40, termMonths: 0 },
        { productId: "gateway-hub", qty: 6, termMonths: 0 },
      ],
    },
    {
      country: "DE",
      name: "Lindenhain Logistik GmbH",
      monthsAgo: 8,
      lines: [
        { productId: "tidewell-growth", qty: 200, termMonths: 36 },
        { productId: "tidewell-vault", qty: 3, termMonths: 24 },
        { productId: "pinecrest-analytics", qty: 150, termMonths: 12 },
      ],
    },
    {
      country: "GB",
      name: "Thornby Maritime Ltd",
      monthsAgo: 2,
      lines: [SAMPLE_LINES[0]!, SAMPLE_LINES[3]!],
    },
  ];

  let renewalOrder: Order | null = null;
  for (const c of customers) {
    const start = addMonths(today, -c.monthsAgo);
    const account = await createAccount(
      ctx,
      `portfolio:${c.country}`,
      {
        ...generateAccountFields(`portfolio:${c.country}`, { country: c.country }),
        name: c.name,
        customerType: "existing" as const,
      },
      start,
    );
    const order = await seedSignedOrder(ctx, account, c.lines, start, next());
    accountIds.push(account.id);
    orderIds.push(order.id);
    if (c.country === "JP") renewalOrder = order;
  }

  // A US prospect: draft order, no contract yet.
  const prospectStart = addMonths(today, -1);
  const prospect = await createAccount(
    ctx,
    "portfolio:US",
    {
      ...generateAccountFields("portfolio:US", { country: "US" }),
      name: "Quill Orchard Inc.",
      customerType: "new" as const,
    },
    prospectStart,
  );
  const draft: Order = {
    id: newId("ord"),
    number: `ORD-${pad(++orders)}`,
    accountId: prospect.id,
    currency: prospect.currency,
    status: "draft",
    lines: seedLines(
      prospect,
      [
        { productId: "pinecrest-analytics", qty: 220, termMonths: 24 },
        { productId: "tidewell-vault", qty: 8, termMonths: 36 },
        { productId: "gateway-hub", qty: 10, termMonths: 0 },
      ],
      prospectStart,
    ),
    rev: 1,
    createdAt: `${prospectStart}T12:00:00.000Z`,
    updatedAt: `${prospectStart}T12:00:00.000Z`,
  };
  await putRecord(ctx, "order", draft, true);
  accountIds.push(prospect.id);
  orderIds.push(draft.id);

  if (renewalOrder) {
    const at = new Date().toISOString();
    const note: Note = {
      id: newId("not"),
      kind: "order",
      recordId: renewalOrder.id,
      body: "Renewal is due soon. The customer asked about moving to a 3 year term for a better rate.",
      createdAt: at,
    };
    await putRecord(ctx, "note", note, true);
    const task: ManualTask = {
      id: newId("tsk"),
      title: "Prepare a 3 year renewal quote",
      note: "Compare the current price with a 3 year term and an uplift cap.",
      dueDate: new Date(Date.parse(today) + 14 * 86_400_000).toISOString().slice(0, 10),
      status: "open",
      link: { kind: "order", id: renewalOrder.id },
      createdAt: at,
      updatedAt: at,
      completedAt: null,
    };
    await putRecord(ctx, "task", task, true);
  }
  return { accountIds, orderIds };
}

/** A US customer with a draft order of 240 lines across the whole catalog, for the pricing sheet. */
async function seedLargeOrder(
  ctx: HandlerCtx,
): Promise<{ accountIds: string[]; orderIds: string[] }> {
  const today = todayIso();
  const start = addMonths(today, -1);
  const account = await createAccount(
    ctx,
    "large:US",
    {
      ...generateAccountFields("large:US", { country: "US" }),
      name: "Meridian Global Holdings",
      customerType: "existing" as const,
    },
    start,
  );
  const existing = (await listRecords<Order>(ctx, "order")).length;
  const order: Order = {
    id: newId("ord"),
    number: `ORD-${pad(existing + 1)}`,
    accountId: account.id,
    currency: account.currency,
    status: "draft",
    lines: [],
    rev: 1,
    createdAt: `${start}T12:00:00.000Z`,
    updatedAt: `${start}T12:00:00.000Z`,
  };
  order.lines = sampleLines(240, `large:${ctx.sid}`).map((l) =>
    buildLine(order, account, l, order.createdAt),
  );
  await putRecord(ctx, "order", order, true);
  return { accountIds: [account.id], orderIds: [order.id] };
}

/** Load an example dataset. Each kind can be loaded once per session. */
export async function seedSample(
  ctx: HandlerCtx,
  kind: SampleKind,
): Promise<{ accountIds: string[]; orderIds: string[] } | null> {
  const metaKey = `s:${ctx.sid}:meta`;
  if (await ctx.store.hget(metaKey, `sample:${kind}`)) return null;
  await ctx.store.hset(metaKey, { [`sample:${kind}`]: "1" });
  try {
    return await (kind === "portfolio" ? seedPortfolio(ctx) : seedLargeOrder(ctx));
  } catch (e) {
    await ctx.store.hdel(metaKey, `sample:${kind}`); // so a failed load (for example, the record cap) can be retried
    throw e;
  }
}
