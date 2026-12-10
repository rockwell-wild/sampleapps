import { getProduct } from "@/lib/catalog";
import { todayIso } from "@/lib/data/records";
import { formatMoney } from "@/lib/money";
import { currentOutcome } from "@/lib/orders/deal-health";
import { impliedDiscountBps } from "@/lib/orders/implied-discount";
import { orderNet } from "@/lib/orders/totals";
import type { Order, OrderLine } from "@/lib/orders/types";
import { priceProductById } from "@/lib/pricing";
import type { ExpectedQuote, Scenario } from "./scenario";
import { TARGET_PLACEHOLDER } from "./scenario";

/**
 * Ground truth from the engine. The expected quote of a scenario is priced with the same engine and the
 * same totals and approval code the app uses, so an expected amount is never typed by hand: if the
 * catalog changes, the engine truth changes with it.
 */

export interface TruthLine {
  productId: string;
  qty: number;
  termMonths: number;
  netMinor: number;
}

export interface Truth {
  currency: ExpectedQuote["currency"];
  lines: TruthLine[];
  netMinor: number;
  approval: { path: "none" | "review" | "approval"; reasons: string[] };
  /** For a target total ask: the target, and the discount that reaches it. */
  target: { minor: number; text: string; bps: number | null } | null;
}

export class TruthError extends Error {}

/** Prices the expected quote. Throws when the expected configuration itself is invalid. */
export function truthFor(s: Scenario, asOf: string = todayIso()): Truth | null {
  const q = s.expect.quote;
  if (!q) return null;
  const lines: OrderLine[] = q.lines.map((l, i) => {
    const p = getProduct(l.productId);
    if (!p) throw new TruthError(`${s.id}: unknown product ${l.productId}`);
    const termMonths = l.termMonths ?? (p.billing === "annual" ? p.defaultTermMonths : 0);
    const r = priceProductById(l.productId, q.currency, {
      qty: l.qty,
      termMonths,
      selection: l.selection ? { ...(p.defaultSelection ?? {}), ...l.selection } : undefined,
      customerType: q.customerType,
      asOf,
    });
    if (!r || !r.ok)
      throw new TruthError(
        `${s.id}: expected line ${i + 1} is not valid: ${r && !r.ok ? r.errors.join("; ") : "no price"}`,
      );
    const { evaluation: _e, ...pricing } = r;
    void _e;
    return {
      id: `ln_truth${i}`,
      productId: p.id,
      productName: p.name,
      sku: p.sku,
      qty: r.qty,
      termMonths: r.termMonths,
      selection: r.selection,
      customerType: q.customerType,
      pricing,
      asOf,
      addedAt: asOf,
    };
  });
  const order: Order = {
    id: "ord_truth00",
    number: "ORD-TRUTH",
    accountId: "acc_truth00",
    currency: q.currency,
    status: "draft",
    lines,
    rev: 1,
    createdAt: asOf,
    updatedAt: asOf,
  };
  const net = orderNet(order);
  const outcome = currentOutcome(order);
  let target: Truth["target"] = null;
  const share = TARGET_PLACEHOLDER.exec(s.email)?.[1];
  if (share) {
    const minor = Math.floor(net * Number(share));
    const r = impliedDiscountBps(order, minor);
    target = {
      minor,
      text: formatMoney(minor, q.currency),
      bps: r.kind === "discount" ? r.bps : r.kind === "met" ? 0 : null,
    };
  }
  return {
    currency: q.currency,
    lines: lines.map((l) => ({
      productId: l.productId,
      qty: l.qty,
      termMonths: l.termMonths,
      netMinor: l.pricing.netTotalMinor,
    })),
    netMinor: net,
    approval: { path: outcome.path, reasons: outcome.reasons },
    target,
  };
}

/** The email as the customer sent it: the target placeholder replaced by the engine-derived amount. */
export function renderEmail(s: Scenario, truth: Truth | null): string {
  if (!TARGET_PLACEHOLDER.test(s.email)) return s.email;
  if (!truth?.target) throw new TruthError(`${s.id}: a target placeholder needs an truth`);
  return s.email.replace(TARGET_PLACEHOLDER, truth.target.text);
}
