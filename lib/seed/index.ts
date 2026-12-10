import "server-only";
import { generateAccountFields } from "@/lib/accounts/generate";
import type { HandlerCtx } from "@/lib/api/endpoint";
import type { Contract } from "@/lib/contracts/types";
import { addMonths } from "@/lib/dates";
import { listRecords, newId, putRecord, todayIso } from "@/lib/data/records";
import type { Note } from "@/lib/notes/types";
import { buildLine } from "@/lib/orders/lines";
import { sampleLines } from "@/lib/orders/sample-lines";
import type { Order } from "@/lib/orders/types";
import { createObligation } from "@/lib/obligations/service";
import type { ManualTask } from "@/lib/tasks/types";

import {
  SAMPLE_LINES,
  createAccount,
  pad,
  seedLines,
  seedSignedOrder,
  type LineSpec,
} from "./core";
import { seedDealHistory } from "./deals";

export type { LineSpec } from "./core";

/**
 * Seeds a prior customer with a signed, active contract that started five months ago, so assets,
 * amendments and prorated pricing can be explored without any setup. Idempotent per session.
 */
export async function seedSampleHistory(
  visitorCtx: HandlerCtx,
): Promise<{ accountId: string } | null> {
  // Example data is spread across the sellers rather than all belonging to whoever clicked.
  const ctx: HandlerCtx = { ...visitorCtx, userId: undefined, seed: true, seedTurns: {} };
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

export type SampleKind = "portfolio" | "large-order" | "deals";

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
        ...generateAccountFields(`portfolio:${c.country}`, { country: c.country, name: c.name }),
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
      ...generateAccountFields("portfolio:US", { country: "US", name: "Quill Orchard Inc." }),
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
    const inDays = (n: number) =>
      new Date(Date.parse(today) + n * 86_400_000).toISOString().slice(0, 10);
    const link = { kind: "order" as const, id: renewalOrder.id };
    await createObligation(ctx, {
      title: "Send 90 day renewal notice",
      description: "The agreement requires written notice before the term ends.",
      type: "notice",
      owner: "Legal",
      priority: "high",
      dueDate: inDays(-3),
      link,
      source: "contract",
    });
    await createObligation(ctx, {
      title: "Deliver quarterly usage report",
      type: "reporting",
      owner: "Customer success",
      status: "in_progress",
      dueDate: inDays(5),
      link,
      source: "contract",
    });
    await createObligation(ctx, {
      title: "Invoice the annual platform fee",
      type: "payment",
      owner: "Finance",
      dueDate: inDays(21),
      link,
      source: "contract",
    });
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
      ...generateAccountFields("large:US", { country: "US", name: "Meridian Global Holdings" }),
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
  visitorCtx: HandlerCtx,
  kind: SampleKind,
): Promise<{ accountIds: string[]; orderIds: string[] } | null> {
  const ctx: HandlerCtx = { ...visitorCtx, userId: undefined, seed: true, seedTurns: {} };
  const metaKey = `s:${ctx.sid}:meta`;
  if (await ctx.store.hget(metaKey, `sample:${kind}`)) return null;
  await ctx.store.hset(metaKey, { [`sample:${kind}`]: "1" });
  try {
    return await (kind === "portfolio"
      ? seedPortfolio(ctx)
      : kind === "deals"
        ? seedDealHistory(ctx)
        : seedLargeOrder(ctx));
  } catch (e) {
    await ctx.store.hdel(metaKey, `sample:${kind}`); // so a failed load (for example, the record cap) can be retried
    throw e;
  }
}
