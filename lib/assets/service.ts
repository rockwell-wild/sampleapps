import "server-only";
import type { HandlerCtx } from "@/lib/api/endpoint";
import { getProduct } from "@/lib/catalog";
import { summarizeSelection } from "@/lib/contracts/summary";
import type { Contract } from "@/lib/contracts/types";
import { addMonths } from "@/lib/dates";
import { derivedId, getRecordAny, insertRecords } from "@/lib/data/records";
import type { Order, OrderLine } from "@/lib/orders/types";
import type { PricedLine } from "@/lib/pricing/types";
import type { Asset } from "./types";
import { SEQ, reserveNumbers } from "@/lib/data/sequence";

const now = () => new Date().toISOString();

export function buildAsset(args: {
  number: string;
  order: Pick<Order, "id" | "accountId" | "currency">;
  contractId: string;
  lineId: string;
  productId: string;
  pricing: PricedLine;
  termStart: string;
  termEnd?: string | null;
  customerType: Asset["customerType"];
  adjust?: Asset["adjust"];
  priceAsOf: string;
  origin: Asset["origin"];
  /** What the term costs when `pricing` covers a different period (co-termed adds). */
  netMinor?: number;
  netBasisDays?: number;
}): Asset {
  const product = getProduct(args.productId);
  const t = now();
  return {
    id: derivedId("ast", `${args.contractId}:${args.lineId}`),
    number: args.number,
    accountId: args.order.accountId,
    orderId: args.order.id,
    contractId: args.contractId,
    lineId: args.lineId,
    productId: args.productId,
    productName: product?.name ?? args.productId,
    sku: product?.sku ?? "",
    config: args.pricing.selection ?? null,
    configSummary: product ? summarizeSelection(product, args.pricing.selection) : "",
    qty: args.pricing.qty,
    termMonths: args.pricing.termMonths,
    termStart: args.termStart,
    termEnd:
      args.termEnd !== undefined
        ? args.termEnd
        : args.pricing.termMonths
          ? addMonths(args.termStart, args.pricing.termMonths)
          : null,
    currency: args.pricing.currency,
    netPriceMinor: args.netMinor ?? args.pricing.netTotalMinor,
    ...(args.netBasisDays ? { netBasisDays: args.netBasisDays } : {}),
    customerType: args.customerType,
    ...(args.adjust ? { adjust: args.adjust } : {}),
    priceAsOf: args.priceAsOf,
    status: "active",
    origin: args.origin,
    pricing: args.pricing,
    revisions: [],
    createdAt: t,
    updatedAt: t,
  };
}

/**
 * One asset per order line, with a snapshot of the configuration and price trace. Written in one
 * batch after a check that they all fit, so a signature never leaves some assets behind.
 */
export async function createAssetsForOrder(
  ctx: HandlerCtx,
  order: Order,
  contract: Contract,
  effectiveDate: string,
): Promise<Asset[]> {
  const created: Asset[] = [];
  const lines = order.lines as OrderLine[];
  // A repeated write replaces the same assets (their ids derive from contract and line), so they keep
  // their numbers; only assets that do not exist yet take new ones.
  const ids = lines.map((l) => derivedId("ast", `${contract.id}:${l.id}`));
  const kept = new Map<string, string>();
  for (const id of ids) {
    const prior = await getRecordAny<Asset>(ctx, "asset", id);
    if (prior) kept.set(id, prior.number);
  }
  const fresh = lines.length - kept.size;
  let n = fresh > 0 ? (await reserveNumbers(ctx, SEQ.asset, fresh)) - 1 : 0;
  for (const [i, line] of lines.entries()) {
    const asset = buildAsset({
      number: kept.get(ids[i]!) ?? SEQ.asset.format(++n),
      order,
      contractId: contract.id,
      lineId: line.id,
      productId: line.productId,
      pricing: line.pricing,
      termStart: effectiveDate,
      customerType: line.customerType,
      adjust: line.adjust,
      priceAsOf: line.asOf,
      origin: { type: "order", id: order.id },
    });
    created.push(asset);
  }
  await insertRecords(ctx, "asset", created, "Signing this contract");
  return created;
}
