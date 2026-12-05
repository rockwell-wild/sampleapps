import type { Order } from "@/lib/orders/types";
import "server-only";
import { ApiError } from "@/lib/api/errors";
import type { HandlerCtx } from "@/lib/api/endpoint";
import type { Account } from "@/lib/accounts/schema";
import { buildAsset } from "@/lib/assets/service";
import type { Asset } from "@/lib/assets/types";
import type { Contract } from "@/lib/contracts/types";
import { summarizeSelection } from "@/lib/contracts/summary";
import { getProduct } from "@/lib/catalog";
import { assertRoomFor, getRecord, listRecords, putRecord } from "@/lib/data/records";
import { computeDelta } from "./engine";
import type { Amendment } from "./types";

const now = () => new Date().toISOString();

/** Active assets of the contract an amendment amends. */
export async function parentAssets(ctx: HandlerCtx, parentContractId: string): Promise<Asset[]> {
  return (await listRecords<Asset>(ctx, "asset")).filter(
    (a) => a.contractId === parentContractId || a.origin.id === parentContractId,
  );
}

/** Every asset that belongs to the contract's order (including ones added by earlier amendments). */
export async function ledgerForOrder(ctx: HandlerCtx, orderId: string): Promise<Asset[]> {
  return (await listRecords<Asset>(ctx, "asset")).filter((a) => a.orderId === orderId);
}

/** Apply a signed amendment: line-item amendments change the asset ledger, term amendments change only the paper. */
export async function applyAmendment(
  ctx: HandlerCtx,
  amendment: Amendment,
  signedContract: Contract,
): Promise<void> {
  const t = now();
  if (amendment.mode === "lines") {
    const account = await getRecord<Account>(ctx, "account", amendment.accountId);
    if (!account) throw new ApiError(404, "not_found", "Account not found");
    const assets = await ledgerForOrder(ctx, amendment.orderId);
    // The order keeps the currency it was sold in, even if the account's currency changed since.
    const currency =
      (await getRecord<Order>(ctx, "order", amendment.orderId))?.currency ?? account.currency;
    const result = computeDelta({
      assets,
      ops: amendment.ops,
      effectiveDate: amendment.effectiveDate,
      currency,
      customerType: account.customerType,
    });
    if (!result.ok)
      throw new ApiError(
        409,
        "amendment_invalid",
        "The amendment no longer applies to the current assets",
        { errors: result.errors },
      );
    // Every added item becomes an asset: refuse before any write if they do not all fit.
    await assertRoomFor(
      ctx,
      result.plans.filter((p) => p?.kind === "add").length,
      "Signing this amendment",
    );
    const byId = new Map(assets.map((a) => [a.id, a]));
    let numberHint = (await listRecords<Asset>(ctx, "asset")).length;
    for (let i = 0; i < amendment.ops.length; i++) {
      const plan = result.plans[i];
      const op = amendment.ops[i]!;
      if (!plan) continue;
      if (plan.kind === "add") {
        numberHint += 1;
        const asset = buildAsset({
          number: `AST-${String(numberHint).padStart(4, "0")}`,
          order: {
            id: amendment.orderId,
            accountId: amendment.accountId,
            currency,
          },
          contractId: amendment.parentContractId,
          lineId: `${amendment.id}_${i}`,
          productId: plan.productId,
          pricing: plan.pricing,
          termStart: plan.termStart,
          termEnd: plan.termEnd,
          customerType: account.customerType,
          priceAsOf: plan.termStart,
          origin: { type: "amendment", id: amendment.id },
          netMinor: plan.netMinor,
          netBasisDays: plan.netBasisDays,
        });
        asset.revisions.push({
          at: t,
          amendmentId: amendment.id,
          description: `Added by ${amendment.number}`,
          qtyBefore: 0,
          qtyAfter: asset.qty,
          netBeforeMinor: 0,
          netAfterMinor: asset.netPriceMinor,
        });
        await putRecord(ctx, "asset", asset, true);
        continue;
      }
      const asset = byId.get(plan.assetId)!;
      if (plan.kind === "remove") {
        await putRecord(
          ctx,
          "asset",
          {
            ...asset,
            status: "removed",
            termEnd: amendment.effectiveDate,
            revisions: [
              ...asset.revisions,
              {
                at: t,
                amendmentId: amendment.id,
                description: `Removed by ${amendment.number}`,
                qtyBefore: asset.qty,
                qtyAfter: 0,
                netBeforeMinor: asset.netPriceMinor,
                netAfterMinor: 0,
              },
            ],
            updatedAt: t,
          } satisfies Asset,
          false,
        );
      } else {
        const product = getProduct(asset.productId);
        await putRecord(
          ctx,
          "asset",
          {
            ...asset,
            qty: plan.pricing.qty,
            config: plan.pricing.selection ?? asset.config,
            configSummary: product
              ? summarizeSelection(product, plan.pricing.selection ?? asset.config ?? undefined)
              : asset.configSummary,
            netPriceMinor: plan.netMinor,
            pricing: plan.pricing,
            revisions: [
              ...asset.revisions,
              {
                at: t,
                amendmentId: amendment.id,
                description:
                  op.op === "upgrade"
                    ? `Configuration upgraded by ${amendment.number}`
                    : `Quantity changed by ${amendment.number}`,
                qtyBefore: asset.qty,
                qtyAfter: plan.pricing.qty,
                netBeforeMinor: asset.netPriceMinor,
                netAfterMinor: plan.netMinor,
              },
            ],
            updatedAt: t,
          } satisfies Asset,
          false,
        );
      }
    }
  }
  await putRecord(
    ctx,
    "amendment",
    {
      ...amendment,
      status: "active",
      appliedAt: t,
      rev: amendment.rev + 1,
      updatedAt: t,
    } satisfies Amendment,
    false,
  );
  void signedContract;
}
