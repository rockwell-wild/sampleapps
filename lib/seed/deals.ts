import "server-only";
import { generateAccountFields } from "@/lib/accounts/generate";
import type { Account } from "@/lib/accounts/schema";
import type { HandlerCtx } from "@/lib/api/endpoint";
import {
  createAmendment,
  createAmendmentContract,
  patchAmendment,
} from "@/lib/api/endpoints/amendments";
import { ledgerForOrder } from "@/lib/amendments/service";
import { auditEvent, createContractRecord, signContract } from "@/lib/contracts/service";
import { generateContractDoc } from "@/lib/contracts/template";
import type { Contract } from "@/lib/contracts/types";
import { addMonths } from "@/lib/dates";
import { getRecord, listRecords, newId, putRecord, todayIso } from "@/lib/data/records";
import { parseDoc } from "@/lib/editor/changes";
import { hashDocument } from "@/lib/hash";
import { approvalLines, fingerprint } from "@/lib/orders/approval";
import type { Order } from "@/lib/orders/types";
import {
  SAMPLE_LINES,
  createAccount,
  pad,
  seedLines,
  seedSignedOrder,
  type LineSpec,
} from "./core";

interface Deal {
  name: string;
  country: "US" | "GB" | "DE";
  monthsAgo: number;
  lines: LineSpec[];
}

const pc = (qty: number, discountBps: number): LineSpec => ({
  productId: "pinecrest-analytics",
  qty,
  termMonths: 12,
  discountBps,
});

/** Closed-won history. Discounts rise with deal size, which is the pattern Smart Price learns from. */
const WON: Deal[] = [
  {
    name: "Harborline Foods Co.",
    country: "US",
    monthsAgo: 14,
    lines: [
      pc(100, 1000),
      { productId: "tidewell-vault", qty: 2, termMonths: 24, discountBps: 800 },
    ],
  },
  {
    name: "Copperfield Health Partners",
    country: "US",
    monthsAgo: 12,
    lines: [pc(300, 1500), { productId: "gateway-hub", qty: 8, termMonths: 0, discountBps: 500 }],
  },
  {
    name: "Alderwick Education Trust",
    country: "GB",
    monthsAgo: 9,
    lines: [pc(180, 1200), { ...SAMPLE_LINES[0]!, discountBps: 1000 }],
  },
  {
    name: "Stonebridge Energy Corp.",
    country: "US",
    monthsAgo: 7,
    lines: [
      pc(500, 1800),
      { productId: "tidewell-growth", qty: 200, termMonths: 36, discountBps: 1400 },
    ],
  },
  {
    name: "Ravenmoor Retail Group",
    country: "DE",
    monthsAgo: 5,
    lines: [
      pc(220, 1300),
      { productId: "edge-sensor-kit", qty: 60, termMonths: 0, discountBps: 600 },
    ],
  },
  {
    name: "Kestrel Media Works",
    country: "US",
    monthsAgo: 3,
    lines: [
      pc(400, 2000),
      { productId: "tidewell-vault", qty: 6, termMonths: 24, discountBps: 1500 },
    ],
  },
];

/** Move a draft contract through review to approved, as the visitor would. */
async function approveContract(ctx: HandlerCtx, c: Contract, by: string): Promise<Contract> {
  const at = new Date().toISOString();
  const next: Contract = {
    ...c,
    status: "approved",
    history: [
      ...c.history,
      { at, from: "draft", to: "in_review", by },
      { at, from: "in_review", to: "approved", by },
    ],
    audit: [
      ...c.audit,
      auditEvent("status_changed", "draft to in_review", by, at),
      auditEvent("status_changed", "in_review to approved", by, at),
    ],
    rev: c.rev + 1,
    updatedAt: at,
  };
  await putRecord(ctx, "contract", next, false);
  return next;
}

async function signAsBilling(ctx: HandlerCtx, c: Contract, account: Account): Promise<void> {
  const documentHash = await hashDocument(parseDoc(c.doc).toJSON());
  await signContract(ctx, c, { name: account.billingContact.name, documentHash });
}

const withParams = (ctx: HandlerCtx, id: string): HandlerCtx => ({ ...ctx, params: { id } });

/** Run a line-item amendment through the real endpoints. `sign` false leaves it as an open draft. */
async function amend(
  ctx: HandlerCtx,
  contract: Contract,
  account: Account,
  ops: unknown[],
  sign: boolean,
): Promise<void> {
  const created = await createAmendment.run(withParams(ctx, contract.id), {
    mode: "lines",
    effectiveDate: todayIso(),
  });
  const amd = created.body;
  await patchAmendment.run(withParams(ctx, amd.id), { ops: ops as never });
  if (!sign) return;
  const made = await createAmendmentContract.run(withParams(ctx, amd.id), undefined);
  const approved = await approveContract(ctx, made.body.contract, "You");
  await signAsBilling(ctx, approved, account);
}

/**
 * Closed-won history and live pipeline: six signed deals with recorded discounts, two contracts waiting
 * (one in review, one approved), two signed amendments and one open amendment. Gives dashboards, the
 * recent-deals evidence behind Smart Price, and the contract and amendment lists real content.
 */
export async function seedDealHistory(
  ctx: HandlerCtx,
): Promise<{ accountIds: string[]; orderIds: string[] }> {
  const today = todayIso();
  let orders = (await listRecords<Order>(ctx, "order")).length;
  let contracts = (await listRecords<Contract>(ctx, "contract")).length;
  const next = () => ({ order: `ORD-${pad(++orders)}`, contract: `CTR-${pad(++contracts)}` });
  const accountIds: string[] = [];
  const orderIds: string[] = [];
  const signed: Array<{ order: Order; account: Account }> = [];

  for (const d of WON) {
    const start = addMonths(today, -d.monthsAgo);
    const account = await createAccount(
      ctx,
      `won:${d.name}`,
      {
        ...generateAccountFields(`won:${d.name}`, { country: d.country, name: d.name }),
        customerType: "existing" as const,
      },
      start,
    );
    const order = await seedSignedOrder(ctx, account, d.lines, start, next());
    accountIds.push(account.id);
    orderIds.push(order.id);
    signed.push({ order, account });
  }

  // Two contracts waiting on people: one in review, one approved and ready to sign.
  const pipeline: Array<{
    name: string;
    lines: LineSpec[];
    stage: "review" | "approved";
    monthsAgo: number;
  }> = [
    {
      name: "Northgate Construction Ltd.",
      stage: "review",
      monthsAgo: 1,
      lines: [pc(250, 2200), { productId: "gateway-hub", qty: 12, termMonths: 0 }],
    },
    {
      name: "Silverpine Biotech Inc.",
      stage: "approved",
      monthsAgo: 1,
      lines: [pc(90, 800), { productId: "tidewell-vault", qty: 4, termMonths: 24 }],
    },
  ];
  for (const p of pipeline) {
    const start = addMonths(today, -p.monthsAgo);
    const account = await createAccount(
      ctx,
      `pipe:${p.name}`,
      {
        ...generateAccountFields(`pipe:${p.name}`, { country: "US", name: p.name }),
        customerType: "new" as const,
      },
      start,
    );
    const n = next();
    const created = `${start}T09:00:00.000Z`;
    const order: Order = {
      id: newId("ord"),
      number: n.order,
      accountId: account.id,
      currency: account.currency,
      status: "draft",
      lines: seedLines(account, p.lines, start),
      rev: 1,
      createdAt: created,
      updatedAt: created,
    };
    if (approvalLines(order).length) {
      const fp = fingerprint(order);
      order.approvals = [
        {
          at: created,
          action: "requested",
          actor: "Sales rep (you)",
          comment: "Competitive bid",
          fingerprint: fp,
        },
        { at: created, action: "approved", actor: "Deal desk approver (demo)", fingerprint: fp },
      ];
    }
    await putRecord(ctx, "order", order, true);
    const contract = await createContractRecord(ctx, {
      kind: "master",
      number: n.contract,
      orderId: order.id,
      accountId: account.id,
      doc: generateContractDoc({ account, order, effectiveDate: start }),
      effectiveDate: start,
      orderRev: order.rev,
      note: "Generated from template",
      createdAt: created,
    });
    if (p.stage === "approved") await approveContract(ctx, contract, "You");
    else {
      const at = created;
      await putRecord(
        ctx,
        "contract",
        {
          ...contract,
          status: "in_review",
          history: [...contract.history, { at, from: "draft", to: "in_review", by: "You" }],
          audit: [...contract.audit, auditEvent("status_changed", "draft to in_review", "You", at)],
          rev: contract.rev + 1,
          updatedAt: at,
        } satisfies Contract,
        false,
      );
    }
    accountIds.push(account.id);
    orderIds.push(order.id);
  }

  // Amendments on closed-won deals: an expansion, an add-on, and one still open.
  const pick = (name: string) => signed.find((s) => s.account.name === name)!;
  const contractOf = async (o: Order) =>
    (await getRecord<Contract>(ctx, "contract", o.contractId!))!;
  const assetOf = async (o: Order, productId: string) =>
    (await ledgerForOrder(ctx, o.id)).find((a) => a.productId === productId)!;

  const alder = pick("Alderwick Education Trust");
  await amend(
    ctx,
    await contractOf(alder.order),
    alder.account,
    [
      {
        op: "changeQty",
        assetId: (await assetOf(alder.order, "pinecrest-analytics")).id,
        qty: 360,
      },
    ],
    true,
  );
  const stone = pick("Stonebridge Energy Corp.");
  await amend(
    ctx,
    await contractOf(stone.order),
    stone.account,
    [{ op: "add", productId: "edge-sensor-kit", qty: 20, termMonths: 0, coTerm: false }],
    true,
  );
  const kestrel = pick("Kestrel Media Works");
  await amend(
    ctx,
    await contractOf(kestrel.order),
    kestrel.account,
    [
      {
        op: "changeQty",
        assetId: (await assetOf(kestrel.order, "pinecrest-analytics")).id,
        qty: 480,
      },
    ],
    false,
  );
  return { accountIds, orderIds };
}
