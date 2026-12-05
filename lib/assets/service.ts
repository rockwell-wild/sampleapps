import "server-only";
import type { HandlerCtx } from "@/lib/api/endpoint";
import { getProduct } from "@/lib/catalog";
import { summarizeSelection } from "@/lib/contracts/summary";
import type { Contract } from "@/lib/contracts/types";
import { addMonths } from "@/lib/dates";
import { derivedId, insertRecords, listRecords } from "@/lib/data/records";
import type { Order, OrderLine } from "@/lib/orders/types";
import type { PricedLine } from "@/lib/pricing/types";
import type { Asset } from "./types";

const now = () => new Date().toISOString();

export const nextAssetNumber = async (ctx: HandlerCtx): Promise<string> =>
  `AST-${String((await listRecords<Asset>(ctx, "asset")).length + 1).padStart(4, "0")}`;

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
  let n = (await listRecords<Asset>(ctx, "asset")).length;
  for (const line of order.lines as OrderLine[]) {
    n += 1;
    const asset = buildAsset({
      number: `AST-${String(n).padStart(4, "0")}`,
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
