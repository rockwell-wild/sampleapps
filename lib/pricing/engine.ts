import type { Product } from "@/lib/catalog/types";
import { allocate, BPS, formatMoney, marginBps, mulDiv, pct, type Currency } from "@/lib/money";
import { evaluate, pricedOptions, type Selection } from "@/lib/rules";
import {
  APPROVAL_DISCOUNT_BPS,
  type PriceInput,
  type PriceResult,
  type ScheduleRow,
  type TraceStep,
} from "./types";

/**
 * Pure, deterministic pricing engine. No I/O, no clock (asOf is injected), no floats.
 * `product` must already be localized to `currency` (see localizeProduct).
 *
 * Pipeline (each step is recorded in the trace, applied or not):
 *   list -> option adders -> ramp | uplift -> volume tier -> promotions -> NET -> rebate -> effective net
 *
 * Conventions (documented in the README):
 *  - Volume tiers are "all units": the qualifying tier's discount applies to the whole line, based on committed qty.
 *  - Discounts compound sequentially on the running total, each rounded half away from zero.
 *  - Rebates are post-sale: they never change the invoiced net, only the effective net.
 *  - Yearly net amounts are allocated with largest-remainder so they sum exactly to the net total.
 */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function priceLine(product: Product, currency: Currency, input: PriceInput): PriceResult {
  const fail = (
    errors: string[],
    extra: Partial<Extract<PriceResult, { ok: false }>> = {},
  ): PriceResult => ({
    ok: false,
    errors,
    violations: [],
    ...extra,
  });
  const money = (m: number) => formatMoney(m, currency);

  /* ------------------------------ validation ------------------------------ */
  if (!ISO_DATE.test(input.asOf)) return fail(["asOf must be an ISO date (YYYY-MM-DD)"]);
  if (!Number.isInteger(input.qty) || input.qty < product.minQty || input.qty > product.maxQty) {
    return fail([`Quantity must be a whole number from ${product.minQty} to ${product.maxQty}`]);
  }
  const annual = product.billing === "annual";
  const termMonths = annual ? input.termMonths : 0;
  if (annual) {
    const okTerm = product.termOptions
      ? product.termOptions.includes(termMonths)
      : Number.isInteger(termMonths) && termMonths >= 1 && termMonths <= 60;
    if (!okTerm) {
      return fail([
        product.termOptions
          ? `Term must be one of ${product.termOptions.join(", ")} months`
          : "Term must be 1 to 60 months",
      ]);
    }
  }
  if (input.adjust?.rampBps && !product.ramp) return fail(["This product has no ramp to edit"]);
  if (input.adjust?.upliftAnnualBps !== undefined && !product.uplift)
    return fail(["This product has no renewal uplift to edit"]);
  const qty = input.qty;
  const scale = (x: number) => (annual ? mulDiv(x, termMonths, 12) : x);

  /* ------------------------------- config --------------------------------- */
  let evaluation: ReturnType<typeof evaluate> | undefined;
  let selection: Selection | undefined;
  if (product.config) {
    selection = input.selection ?? product.defaultSelection ?? {};
    evaluation = evaluate(product.config, selection, qty);
    if (!evaluation.valid) {
      return {
        ok: false,
        errors: evaluation.violations.map((v) => v.message),
        violations: evaluation.violations,
        evaluation,
      };
    }
  }

  /* ----------------------- base amounts and total cost -------------------- */
  const steps: TraceStep[] = [];
  let costTotal = scale(product.costUnitMinor * qty);
  let running = 0;
  const push = (s: Omit<TraceStep, "runningMinor" | "marginBps"> & { runningMinor?: number }) => {
    steps.push({
      ...s,
      runningMinor: s.runningMinor ?? running,
      marginBps: marginBps(s.runningMinor ?? running, costTotal),
    });
  };
  // Margin on each step is computed against the final cost; patched after cost is known (ramp may change it).
  const pending: Array<() => void> = [];

  const baseList = scale(product.listUnitMinor * qty);
  const unitLabel = qty === 1 ? product.unit : `${product.unit}s`;
  const listReason = annual
    ? `${qty} ${unitLabel} x ${money(product.listUnitMinor)} per ${product.unit} per year x ${termMonths} months`
    : `${qty} ${unitLabel} x ${money(product.listUnitMinor)}`;
  running = baseList;
  pending.push(() =>
    push({
      id: "list",
      kind: "list",
      label: "List price",
      reason: listReason,
      deltaMinor: baseList,
      applied: true,
      runningMinor: baseList,
    }),
  );

  // Option adders (configurable and parametric products).
  if (product.config && evaluation) {
    for (const o of pricedOptions(product.config, evaluation)) {
      const delta = o.mode === "per_unit" ? scale(o.amountMinor * qty) : scale(o.amountMinor);
      costTotal += o.mode === "per_unit" ? scale(o.costMinor * qty) : scale(o.costMinor);
      running += delta;
      const snapshot = running;
      const reason = o.waived
        ? "Included with your edition (waived)"
        : o.mode === "per_unit"
          ? `${money(o.amountMinor)} per ${product.unit}${annual ? " per year" : ""} x ${qty}`
          : `${money(o.amountMinor)} flat${annual ? " per year" : ""}`;
      pending.push(() =>
        push({
          id: `adder:${o.ref}`,
          kind: "adder",
          label: `${o.attributeLabel}: ${o.label}`,
          reason,
          deltaMinor: delta,
          applied: !o.waived,
          runningMinor: snapshot,
        }),
      );
    }
  }
  const grossList = running;

  /* ------------------------- ramp / uplift schedule ----------------------- */
  let schedule: ScheduleRow[] = [];
  if (product.ramp || product.uplift) {
    if (termMonths % 12 !== 0 || termMonths < 12)
      return fail(["Term must be whole years for this product"]);
    const nYears = termMonths / 12;
    const unit = product.listUnitMinor;

    if (product.ramp) {
      if (product.ramp.years.length !== nYears) {
        return fail([`This ramp covers ${product.ramp.years.length} years`]);
      }
      const custom = input.adjust?.rampBps;
      if (custom && custom.length !== nYears)
        return fail([`The ramp needs one percentage for each of the ${nYears} years`]);
      const years = product.ramp.years.map((y, i) => ({ ...y, bps: custom ? custom[i]! : y.bps }));
      const rows: ScheduleRow[] = years.map((y) => {
        const rQty = product.ramp!.dimension === "quantity" ? mulDiv(qty, y.bps, BPS) : qty;
        const rUnit = product.ramp!.dimension === "price" ? mulDiv(unit, y.bps, BPS) : unit;
        return {
          year: y.year,
          qty: rQty,
          unitListMinor: rUnit,
          listMinor: rUnit * rQty,
          netMinor: 0,
          capped: false,
        };
      });
      const rampedTotal = rows.reduce((a, r) => a + r.listMinor, 0);
      if (product.ramp.dimension === "quantity") {
        costTotal = rows.reduce((a, r) => a + product.costUnitMinor * r.qty, 0);
      }
      const delta = rampedTotal - running;
      running = rampedTotal;
      const snapshot = running;
      const desc = years.map((y) => `Y${y.year} ${y.bps / 100}%`).join(", ");
      pending.push(() =>
        push({
          id: "ramp",
          kind: "ramp",
          label: "Ramp schedule",
          reason: `${product.ramp!.dimension === "quantity" ? "Committed quantity" : "Unit price"} ramps: ${desc}${custom ? " (edited for this deal)" : ""}`,
          deltaMinor: delta,
          applied: true,
          runningMinor: snapshot,
        }),
      );
      schedule = rows;
    } else if (product.uplift) {
      const { capBps } = product.uplift;
      const annualBps = input.adjust?.upliftAnnualBps ?? product.uplift.annualBps;
      const edited = input.adjust?.upliftAnnualBps !== undefined;
      const cap = BPS + capBps;
      let factor = BPS;
      const rows: ScheduleRow[] = [];
      const capNotes: number[] = [];
      for (let y = 1; y <= nYears; y++) {
        let capped = false;
        if (y > 1) {
          const uncapped = mulDiv(factor, BPS + annualBps, BPS);
          if (uncapped > cap) {
            factor = cap;
            capped = true;
            capNotes.push(y);
          } else {
            factor = uncapped;
          }
        }
        const unitY = mulDiv(unit, factor, BPS);
        rows.push({
          year: y,
          qty,
          unitListMinor: unitY,
          listMinor: mulDiv(unit * qty, factor, BPS),
          netMinor: 0,
          capped,
        });
      }
      const upliftedTotal = rows.reduce((a, r) => a + r.listMinor, 0);
      const delta = upliftedTotal - running;
      running = upliftedTotal;
      const snapshot = running;
      const capText = capNotes.length
        ? ` Cap of ${capBps / 100}% reached in year ${capNotes[0]}.`
        : "";
      pending.push(() =>
        push({
          id: "uplift",
          kind: "uplift",
          label: "Renewal uplift",
          reason: `${annualBps / 100}% per renewal year${edited ? " (edited for this deal)" : ""}, capped at ${capBps / 100}% over year 1.${capText}`,
          deltaMinor: delta,
          applied: nYears > 1,
          runningMinor: snapshot,
        }),
      );
      schedule = rows;
    }
  }

  /* ------------------------------ volume tier ----------------------------- */
  if (product.volumeTiers?.length) {
    const tiers = [...product.volumeTiers].sort((a, b) => a.minQty - b.minQty);
    const hit = [...tiers].reverse().find((t) => qty >= t.minQty);
    const next = tiers.find((t) => t.minQty > qty);
    if (hit) {
      const delta = -pct(running, hit.discountBps);
      running += delta;
      const snapshot = running;
      pending.push(() =>
        push({
          id: "volume",
          kind: "volume",
          label: `Volume discount (${hit.discountBps / 100}%)`,
          reason: `Tier ${hit.minQty}+ ${product.unit}s applies to all ${qty}.${next ? ` Next tier: ${next.minQty}+ for ${next.discountBps / 100}%.` : ""}`,
          deltaMinor: delta,
          applied: true,
          runningMinor: snapshot,
        }),
      );
    } else {
      const snapshot = running;
      const first = tiers[0]!;
      pending.push(() =>
        push({
          id: "volume",
          kind: "volume",
          label: "Volume discount",
          reason: `No tier at ${qty}. First tier: ${first.minQty}+ ${product.unit}s for ${first.discountBps / 100}% off.`,
          deltaMinor: 0,
          applied: false,
          runningMinor: snapshot,
        }),
      );
    }
  }

  /* ------------------------------- promotions ----------------------------- */
  for (const promo of product.promotions ?? []) {
    const why: string[] = [];
    if (input.asOf < promo.startDate) why.push(`starts ${promo.startDate}`);
    if (input.asOf > promo.endDate) why.push(`expired ${promo.endDate}`);
    const e = promo.eligibility;
    if (e?.minQty !== undefined && qty < e.minQty)
      why.push(`requires at least ${e.minQty} ${product.unit}s (you have ${qty})`);
    if (e?.minTermMonths !== undefined && termMonths < e.minTermMonths)
      why.push(`requires a term of at least ${e.minTermMonths} months`);
    if (e?.customerTypes && !e.customerTypes.includes(input.customerType ?? "existing")) {
      why.push(`for ${e.customerTypes.join(" or ")} customers only`);
    }
    if (why.length === 0) {
      const delta = -pct(running, promo.discountBps);
      running += delta;
      const snapshot = running;
      pending.push(() =>
        push({
          id: `promo:${promo.id}`,
          kind: "promo",
          label: `${promo.label} (${promo.discountBps / 100}%)`,
          reason: `Eligible: valid ${promo.startDate} to ${promo.endDate}`,
          deltaMinor: delta,
          applied: true,
          runningMinor: snapshot,
        }),
      );
    } else {
      const snapshot = running;
      pending.push(() =>
        push({
          id: `promo:${promo.id}`,
          kind: "promo",
          label: promo.label,
          reason: `Not applied: ${why.join("; ")}`,
          deltaMinor: 0,
          applied: false,
          runningMinor: snapshot,
        }),
      );
    }
  }

  /* ------------------------------ manual discount ------------------------- */
  const manualBps = input.adjust?.discountBps ?? 0;
  if (manualBps > 0) {
    const delta = -pct(running, manualBps);
    running += delta;
    const snapshot = running;
    const note = input.adjust?.discountReason?.trim();
    pending.push(() =>
      push({
        id: "discount",
        kind: "discount",
        label: `Negotiated discount (${manualBps / 100}%)`,
        reason: `${note ? `${note}. ` : ""}${manualBps > APPROVAL_DISCOUNT_BPS ? `Above ${APPROVAL_DISCOUNT_BPS / 100}%: needs approval.` : "Within your approval limit."}`,
        deltaMinor: delta,
        applied: true,
        runningMinor: snapshot,
      }),
    );
  }

  /* ----------------------------------- net -------------------------------- */
  const net = running;
  pending.push(() =>
    push({
      id: "net",
      kind: "net",
      label: "Net price",
      reason: "Invoiced amount",
      deltaMinor: 0,
      applied: true,
      runningMinor: net,
    }),
  );

  /* ---------------------------------- rebate ------------------------------ */
  let rebate = 0;
  if (product.rebate) {
    const r = product.rebate;
    if (net >= r.thresholdMinor) {
      rebate = pct(net, r.rateBps);
      pending.push(() =>
        push({
          id: `rebate:${r.id}`,
          kind: "rebate",
          label: `${r.label} (${r.rateBps / 100}%)`,
          reason: `Net ${money(net)} meets the ${money(r.thresholdMinor)} threshold. Paid after the sale; shown as effective net.`,
          deltaMinor: -rebate,
          applied: true,
          runningMinor: net - rebate,
        }),
      );
    } else {
      pending.push(() =>
        push({
          id: `rebate:${r.id}`,
          kind: "rebate",
          label: r.label,
          reason: `Not earned: net ${money(net)} is ${money(r.thresholdMinor - net)} below the ${money(r.thresholdMinor)} threshold.`,
          deltaMinor: 0,
          applied: false,
          runningMinor: net,
        }),
      );
    }
  }

  // Materialize the trace now that total cost is final.
  for (const fn of pending) fn();

  /* -------------------------- schedule net allocation --------------------- */
  if (schedule.length) {
    const parts = allocate(
      net,
      schedule.map((r) => r.listMinor),
    );
    schedule = schedule.map((r, i) => ({ ...r, netMinor: parts[i]! }));
  }

  const effective = net - rebate;
  const warnings: string[] = [];
  if (manualBps > APPROVAL_DISCOUNT_BPS)
    warnings.push(
      `A ${manualBps / 100}% discount needs approval (limit ${APPROVAL_DISCOUNT_BPS / 100}%).`,
    );
  if (net < costTotal) warnings.push("Net price is below cost.");
  else if (effective < costTotal) warnings.push("Effective net after rebate is below cost.");

  return {
    ok: true,
    productId: product.id,
    currency,
    qty,
    termMonths,
    selection: evaluation?.normalized,
    grossListMinor: grossList,
    netTotalMinor: net,
    rebateMinor: rebate,
    effectiveNetTotalMinor: effective,
    costTotalMinor: costTotal,
    marginBps: marginBps(net, costTotal),
    effectiveMarginBps: marginBps(effective, costTotal),
    steps,
    schedule,
    warnings,
    evaluation,
  };
}
