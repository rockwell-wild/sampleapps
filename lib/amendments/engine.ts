import type { Asset } from "@/lib/assets/types";
import type { CustomerType } from "@/lib/catalog/types";
import {
  MAX_MANUAL_DISCOUNT_BPS,
  type PriceAdjust,
  type PricedLine,
  type PriceResult,
} from "@/lib/pricing/types";
import { getProduct, localizeProduct } from "@/lib/catalog";
import { addMonths, diffDays, maxDate } from "@/lib/dates";
import { formatMoney, mulDiv, type Currency } from "@/lib/money";
import { priceLine } from "@/lib/pricing";
import type { Selection } from "@/lib/rules";
import type { AmendmentDelta, AmendmentOp, DeltaLine } from "./types";

/**
 * Pure amendment pricing. Given the parent contract's active assets and a list of operations,
 * computes what each operation adds or credits, prorated by days for the co-termed period.
 *
 *  - remove / changeQty / upgrade on a recurring asset: delta = (new full-term net - old full-term net)
 *    x remainingDays / termDays, i.e. only the unexpired part of the term is charged or credited.
 *  - add with co-term: the 12-month net of the new item x remainingDays / 365 (a 365-day year basis).
 *  - add without co-term: the full new-term net.
 *  - one-time (hardware) items are never prorated; they can only be added or increased.
 *
 * No I/O. `effectiveDate` is injected.
 */

export const YEAR_DAYS = 365;

export interface DeltaInput {
  assets: Asset[];
  ops: AmendmentOp[];
  effectiveDate: string;
  currency: Currency;
  customerType: CustomerType;
}

/** What applying one operation does to the asset ledger. Produced alongside the delta so the apply step never reprices. */
export type OpPlan =
  | {
      kind: "add";
      productId: string;
      pricing: PricedLine;
      termStart: string;
      termEnd: string | null;
    }
  | { kind: "remove"; assetId: string }
  | { kind: "update"; assetId: string; pricing: PricedLine };

export type DeltaResult =
  | { ok: true; delta: AmendmentDelta; plans: Array<OpPlan | undefined> }
  | { ok: false; errors: string[] };

const sel = (s: Selection | Record<string, string[]> | undefined): Selection | undefined =>
  s as Selection | undefined;

/**
 * Price an existing asset at a new quantity or configuration on the terms it was sold on: its own
 * customer type, negotiated discount, ramp and uplift, and catalog date.
 *
 * Assets stored before those terms were kept have no `priceAsOf`. For them the negotiated discount is
 * recovered from what was paid against the catalog price of the old quantity, and applied as a
 * discount like any other, so the trace still explains the number.
 */
function reprice(
  asset: Asset,
  product: ReturnType<typeof localizeProduct>,
  currency: Currency,
  qty: number,
  selection: Selection | undefined,
): PriceResult {
  const at = (q: number, s: Selection | undefined, adjust: PriceAdjust | undefined) =>
    priceLine(product, currency, {
      qty: q,
      termMonths: asset.termMonths,
      selection: s,
      customerType: asset.customerType,
      asOf: asset.priceAsOf ?? asset.termStart,
      ...(adjust ? { adjust } : {}),
    });
  if (asset.priceAsOf) return at(qty, selection, asset.adjust);
  const before = at(asset.qty, sel(asset.config ?? undefined), undefined);
  if (!before.ok || before.netTotalMinor <= asset.netPriceMinor)
    return at(qty, selection, undefined);
  const discountBps = Math.min(
    MAX_MANUAL_DISCOUNT_BPS,
    Math.round(10_000 - (asset.netPriceMinor * 10_000) / before.netTotalMinor),
  );
  return at(qty, selection, {
    discountBps,
    discountReason: "Discount carried over from the signed price",
  });
}

export function computeDelta({
  assets,
  ops,
  effectiveDate,
  currency,
  customerType,
}: DeltaInput): DeltaResult {
  const errors: string[] = [];
  const active = assets.filter((a) => a.status === "active");
  const byId = new Map(active.map((a) => [a.id, a]));
  const recurring = active.filter((a) => a.termEnd !== null);
  const coTermEnd = maxDate(recurring.map((a) => a.termEnd!));
  const touched = new Set<string>();
  const lines: DeltaLine[] = [];
  const plans: Array<OpPlan | undefined> = [];
  const money = (m: number) => formatMoney(m, currency);

  ops.forEach((op, i) => {
    const err = (m: string) => errors.push(`Change ${i + 1}: ${m}`);

    if (op.op === "add") {
      const base = getProduct(op.productId);
      if (!base) return err("unknown product");
      const product = localizeProduct(base, currency);
      if (op.coTerm && product.billing === "annual") {
        if (!coTermEnd) return err("there is no recurring term to co-term with");
        if (product.ramp || product.uplift)
          return err(`${product.name} has a fixed multi-year term and cannot be co-termed`);
        const remaining = diffDays(effectiveDate, coTermEnd);
        if (remaining <= 0) return err("the contract term has already ended");
        const term12 = product.termOptions ? (product.termOptions.includes(12) ? 12 : null) : 12;
        if (term12 === null) return err(`${product.name} cannot be priced for a 12-month period`);
        const r = priceLine(product, currency, {
          qty: op.qty,
          termMonths: 12,
          selection: sel(op.selection),
          customerType,
          asOf: effectiveDate,
        });
        if (!r.ok) return err(r.errors.join(" "));
        const prorated = mulDiv(r.netTotalMinor, remaining, YEAR_DAYS);
        lines.push({
          opIndex: i,
          kind: "added",
          assetId: null,
          productName: product.name,
          description: `Add ${op.qty} ${product.unit}${op.qty === 1 ? "" : "s"}, co-termed to ${coTermEnd}`,
          qtyBefore: null,
          qtyAfter: op.qty,
          proration: { remainingDays: remaining, totalDays: YEAR_DAYS },
          deltaMinor: prorated,
          note: `${money(r.netTotalMinor)} for 12 months x ${remaining}/${YEAR_DAYS} days`,
        });
        plans[i] = {
          kind: "add",
          productId: product.id,
          pricing: r,
          termStart: effectiveDate,
          termEnd: coTermEnd,
        };
        return;
      }
      const r = priceLine(product, currency, {
        qty: op.qty,
        termMonths: product.billing === "annual" ? op.termMonths : 0,
        selection: sel(op.selection),
        customerType,
        asOf: effectiveDate,
      });
      if (!r.ok) return err(r.errors.join(" "));
      lines.push({
        opIndex: i,
        kind: "added",
        assetId: null,
        productName: product.name,
        description:
          product.billing === "annual"
            ? `Add ${op.qty} ${product.unit}${op.qty === 1 ? "" : "s"} for ${op.termMonths} months`
            : `Add ${op.qty} ${product.unit}${op.qty === 1 ? "" : "s"}`,
        qtyBefore: null,
        qtyAfter: op.qty,
        proration: null,
        deltaMinor: r.netTotalMinor,
        note:
          product.billing === "annual" ? "Full new term, not co-termed" : "One-time, not prorated",
      });
      plans[i] = {
        kind: "add",
        productId: product.id,
        pricing: r,
        termStart: effectiveDate,
        termEnd: product.billing === "annual" ? addMonths(effectiveDate, op.termMonths) : null,
      };
      return;
    }

    const asset = byId.get(op.assetId);
    if (!asset) return err("that asset is not active on this contract");
    if (touched.has(asset.id)) return err(`${asset.productName} is changed more than once`);
    touched.add(asset.id);
    const base = getProduct(asset.productId);
    if (!base) return err("unknown product");
    const product = localizeProduct(base, currency);
    const isRecurring = asset.termEnd !== null;

    let remaining = 0;
    let total = 0;
    if (isRecurring) {
      total = diffDays(asset.termStart, asset.termEnd!);
      remaining = diffDays(effectiveDate, asset.termEnd!);
      if (diffDays(asset.termStart, effectiveDate) < 0)
        return err(`${asset.productName} has not started by the effective date`);
      if (remaining <= 0) return err(`${asset.productName} has already ended`);
    }

    if (op.op === "remove") {
      if (!isRecurring)
        return err(`${asset.productName} is delivered hardware and cannot be removed`);
      const credit = -mulDiv(asset.netPriceMinor, remaining, total);
      lines.push({
        opIndex: i,
        kind: "removed",
        assetId: asset.id,
        productName: asset.productName,
        description: `Remove ${asset.qty} ${product.unit}${asset.qty === 1 ? "" : "s"}`,
        qtyBefore: asset.qty,
        qtyAfter: 0,
        proration: { remainingDays: remaining, totalDays: total },
        deltaMinor: credit,
        note: `Credit ${money(asset.netPriceMinor)} x ${remaining}/${total} days remaining`,
      });
      plans[i] = { kind: "remove", assetId: asset.id };
      return;
    }

    const newQty = op.op === "changeQty" ? op.qty : asset.qty;
    const newSelection = op.op === "upgrade" ? op.selection : sel(asset.config ?? undefined);
    if (op.op === "upgrade" && !product.config)
      return err(`${asset.productName} has no configuration to upgrade`);
    if (op.op === "changeQty" && newQty === asset.qty) return err("the quantity is unchanged");
    const r = reprice(asset, product, currency, newQty, newSelection);
    if (!r.ok) return err(r.errors.join(" "));

    if (!isRecurring) {
      if (op.op === "upgrade")
        return err(`${asset.productName} is delivered hardware and cannot be upgraded`);
      if (newQty < asset.qty)
        return err(`${asset.productName} is delivered hardware: quantity can only increase`);
      lines.push({
        opIndex: i,
        kind: "changed",
        assetId: asset.id,
        productName: asset.productName,
        description: `Increase from ${asset.qty} to ${newQty}`,
        qtyBefore: asset.qty,
        qtyAfter: newQty,
        proration: null,
        deltaMinor: r.netTotalMinor - asset.netPriceMinor,
        note: "One-time, not prorated",
      });
      plans[i] = { kind: "update", assetId: asset.id, pricing: r };
      return;
    }
    const oldRemaining = mulDiv(asset.netPriceMinor, remaining, total);
    const newRemaining = mulDiv(r.netTotalMinor, remaining, total);
    lines.push({
      opIndex: i,
      kind: "changed",
      assetId: asset.id,
      productName: asset.productName,
      description:
        op.op === "upgrade"
          ? "Upgrade configuration"
          : `Change quantity from ${asset.qty} to ${newQty}`,
      qtyBefore: asset.qty,
      qtyAfter: newQty,
      proration: { remainingDays: remaining, totalDays: total },
      deltaMinor: newRemaining - oldRemaining,
      note: `(${money(r.netTotalMinor)} - ${money(asset.netPriceMinor)}) x ${remaining}/${total} days remaining`,
    });
    plans[i] = { kind: "update", assetId: asset.id, pricing: r };
  });

  if (errors.length) return { ok: false, errors };
  const total = lines.reduce((a, l) => a + l.deltaMinor, 0);
  return {
    ok: true,
    delta: {
      currency,
      effectiveDate,
      coTermEnd,
      added: lines.filter((l) => l.kind === "added"),
      removed: lines.filter((l) => l.kind === "removed"),
      changed: lines.filter((l) => l.kind === "changed"),
      totalMinor: total,
    },
    plans,
  };
}

export { addMonths };
