import type { Product } from "@/lib/catalog/types";
import { effectiveDiscountBps, stackBps } from "./discount";
import { allocate, BPS, formatMoney, marginBps, mulDiv, pct, type Currency } from "@/lib/money";
import { evaluate, pricedOptions } from "@/lib/rules/evaluate";
import type { Selection } from "@/lib/rules";
import {
  APPROVAL_DISCOUNT_BPS,
  MAX_MANUAL_DISCOUNT_BPS,
  MAX_PERIODS,
  RAMP_PERIOD_MONTHS,
  type InvoiceRow,
  type PeriodRow,
  type PriceInput,
  type PriceResult,
  type ScheduleRow,
  type TraceStep,
  RAMP_FLOOR_BPS,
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
  if ((input.adjust?.rampPeriod || input.adjust?.periodDiscountBps) && !product.ramp)
    return fail(["Ramp periods and period discounts apply to ramp products only"]);
  if (input.adjust?.billing && !annual)
    return fail(["One-time items are invoiced once, so billing frequency does not apply"]);
  if (input.adjust?.periodDiscountBps?.some((b) => b > MAX_MANUAL_DISCOUNT_BPS || b < 0))
    return fail([`Period discounts must be 0 to ${MAX_MANUAL_DISCOUNT_BPS / 100}%`]);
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
  // What the catalog schedule would list at, when the deal edits it; and the note the trace adds when
  // the edit brings the price below it (set once the edited total is known).
  let catalogScheduleMinor: number | null = null;
  let scheduleNote = "";
  let schedule: ScheduleRow[] = [];
  let periodRows: Array<{ startMonth: number; months: number; qty: number; listMinor: number }> =
    [];
  if (product.ramp || product.uplift) {
    if (termMonths % 12 !== 0 || termMonths < 12)
      return fail(["Term must be whole years for this product"]);
    const nYears = termMonths / 12;
    const unit = product.listUnitMinor;

    if (product.ramp) {
      if (product.ramp.years.length !== nYears) {
        return fail([`This ramp covers ${product.ramp.years.length} years`]);
      }
      const period = input.adjust?.rampPeriod ?? "yearly";
      const pm = RAMP_PERIOD_MONTHS[period];
      const nPeriods = termMonths / pm;
      if (nPeriods > MAX_PERIODS) return fail([`At most ${MAX_PERIODS} ramp periods`]);
      const custom = input.adjust?.rampBps;
      if (custom && custom.length !== nPeriods)
        return fail([
          period === "yearly"
            ? `The ramp needs one percentage for each of the ${nYears} years`
            : `The ramp needs one percentage for each of the ${nPeriods} ${period} periods`,
        ]);
      const perDisc = input.adjust?.periodDiscountBps;
      if (perDisc && perDisc.length !== nPeriods)
        return fail([`Period discounts need one value for each of the ${nPeriods} periods`]);
      if (custom?.some((b) => b < RAMP_FLOOR_BPS))
        return fail([
          `Each ramp period must commit at least ${RAMP_FLOOR_BPS / 100}% of the full ${product.ramp.dimension}`,
        ]);
      const catalogBps = (startMonth: number) =>
        product.ramp!.years[Math.floor(startMonth / 12)]!.bps;
      const periodList = (startMonth: number, bps: number) => {
        const rQty = product.ramp!.dimension === "quantity" ? mulDiv(qty, bps, BPS) : qty;
        const rUnit = product.ramp!.dimension === "price" ? mulDiv(unit, bps, BPS) : unit;
        return { rQty, rUnit, listMinor: mulDiv(rUnit * rQty, pm, 12) };
      };
      const byPeriod = Array.from({ length: nPeriods }, (_, i) => {
        const startMonth = i * pm;
        const bps = custom ? custom[i]! : catalogBps(startMonth);
        return { startMonth, bps, ...periodList(startMonth, bps) };
      });
      // The same periods on the catalog ramp: an edited ramp below it is a discount.
      catalogScheduleMinor = byPeriod.reduce(
        (a, r) => a + periodList(r.startMonth, catalogBps(r.startMonth)).listMinor,
        0,
      );
      periodRows = byPeriod.map((r) => ({
        startMonth: r.startMonth,
        months: pm,
        qty: r.rQty,
        listMinor: r.listMinor,
      }));
      // The contract-year schedule that contracts and assets read: periods rolled up by year.
      const rows: ScheduleRow[] = Array.from({ length: nYears }, (_, y) => {
        const inYear = byPeriod.filter((r) => Math.floor(r.startMonth / 12) === y);
        return {
          year: y + 1,
          qty: mulDiv(
            inYear.reduce((a, r) => a + r.rQty * pm, 0),
            1,
            12,
          ),
          unitListMinor: inYear[0]!.rUnit,
          listMinor: inYear.reduce((a, r) => a + r.listMinor, 0),
          netMinor: 0,
          capped: false,
        };
      });
      const rampedTotal = rows.reduce((a, r) => a + r.listMinor, 0);
      if (product.ramp.dimension === "quantity") {
        costTotal = byPeriod.reduce(
          (a, r) => a + mulDiv(product.costUnitMinor * r.rQty, pm, 12),
          0,
        );
      }
      const delta = rampedTotal - running;
      running = rampedTotal;
      const snapshot = running;
      const bpsList = byPeriod.map((r) => r.bps);
      const desc =
        period === "yearly"
          ? rows.map((y, i) => `Y${y.year} ${bpsList[i]! / 100}%`).join(", ")
          : `${nPeriods} ${period} periods from ${Math.min(...bpsList) / 100}% to ${Math.max(...bpsList) / 100}%`;
      pending.push(() =>
        push({
          id: "ramp",
          kind: "ramp",
          label: "Ramp schedule",
          reason: `${product.ramp!.dimension === "quantity" ? "Committed quantity" : "Unit price"} ramps: ${desc}${custom || period !== "yearly" ? " (edited for this deal)" : ""}${scheduleNote ? `.${scheduleNote}` : ""}`,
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
      const totalAt = (bps: number) => {
        let f = BPS;
        let total = 0;
        for (let y = 1; y <= nYears; y++) {
          if (y > 1) f = Math.min(cap, mulDiv(f, BPS + bps, BPS));
          total += mulDiv(unit * qty, f, BPS);
        }
        return total;
      };
      catalogScheduleMinor = totalAt(product.uplift.annualBps);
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
          reason: `${annualBps / 100}% per renewal year${edited ? " (edited for this deal)" : ""}, capped at ${capBps / 100}% over year 1.${capText}${scheduleNote}`,
          deltaMinor: delta,
          applied: nYears > 1,
          runningMinor: snapshot,
        }),
      );
      schedule = rows;
    }
  }

  const scheduleShortfall =
    catalogScheduleMinor === null ? 0 : Math.max(0, catalogScheduleMinor - running);
  // Rounded up, so a shortfall just past the approval limit is never rounded under it.
  const scheduleDiscountBps = scheduleShortfall
    ? Math.ceil((scheduleShortfall * BPS) / catalogScheduleMinor!)
    : 0;
  if (scheduleDiscountBps)
    scheduleNote = ` ${money(scheduleShortfall)} below the catalog schedule: counts as a ${scheduleDiscountBps / 100}% discount toward approval.`;
  // Savings are measured from the catalog schedule, so an edit below it shows as a saving as well as
  // counting toward approval; an edit above it simply lists higher.
  const scheduledList = running + scheduleShortfall;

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

  /* ---------------------------- period discounts -------------------------- */
  const perDisc = input.adjust?.periodDiscountBps;
  let periodNets: number[] | null = null;
  if (periodRows.length) {
    const before = allocate(
      running,
      periodRows.map((r) => r.listMinor),
    );
    const deltas = before.map((n, i) => -pct(n, perDisc?.[i] ?? 0));
    periodNets = before.map((n, i) => n + deltas[i]!);
    const total = deltas.reduce((a, d) => a + d, 0);
    if (total < 0) {
      running += total;
      const snapshot = running;
      const used = (perDisc ?? []).filter((b) => b > 0);
      pending.push(() =>
        push({
          id: "period-discounts",
          kind: "discount",
          label: `Period discounts (${used.length} of ${periodRows.length} periods)`,
          reason: `Extra discount on selected ramp periods, up to ${Math.max(...used) / 100}%.${effectiveDiscountBps(input.adjust) > APPROVAL_DISCOUNT_BPS ? " Above the approval limit: needs approval." : ""}`,
          deltaMinor: total,
          applied: true,
          runningMinor: snapshot,
        }),
      );
    }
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
  // The threshold is an annual spend: a multi-year term is compared per year, and the rebate is paid
  // on the whole net once it is earned.
  let rebate = 0;
  if (product.rebate) {
    const r = product.rebate;
    const perYear = annual && termMonths > 12;
    // Rounded down, so a term earns the rebate only when its spend per year truly reaches the threshold.
    const spend = perYear ? Math.floor((net * 12) / termMonths) : net;
    const spendText = perYear
      ? `Annual spend ${money(spend)} (${money(net)} over ${termMonths} months)`
      : `Net ${money(net)}`;
    if (spend >= r.thresholdMinor) {
      rebate = pct(net, r.rateBps);
      pending.push(() =>
        push({
          id: `rebate:${r.id}`,
          kind: "rebate",
          label: `${r.label} (${r.rateBps / 100}%)`,
          reason: `${spendText} meets the ${money(r.thresholdMinor)} threshold. Paid after the sale; shown as effective net.`,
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
          reason: `Not earned: ${spendText.charAt(0).toLowerCase()}${spendText.slice(1)} is ${money(r.thresholdMinor - spend)} below the ${money(r.thresholdMinor)} threshold.`,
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
  let periods: PeriodRow[] | undefined;
  if (periodNets) {
    periods = periodRows.map((r, i) => {
      const y = Math.floor(r.startMonth / 12) + 1;
      const within = r.startMonth % 12;
      const label =
        r.months === 12
          ? `Year ${y}`
          : r.months === 3
            ? `Y${y} Q${within / 3 + 1}`
            : `Y${y} M${within + 1}`;
      return {
        index: i,
        label,
        startMonth: r.startMonth,
        months: r.months,
        qty: r.qty,
        listMinor: r.listMinor,
        discountBps: perDisc?.[i] ?? 0,
        netMinor: periodNets![i]!,
      };
    });
    schedule = schedule.map((r) => ({
      ...r,
      netMinor: periods!
        .filter((p) => Math.floor(p.startMonth / 12) + 1 === r.year)
        .reduce((a, p) => a + p.netMinor, 0),
    }));
  } else if (schedule.length) {
    const parts = allocate(
      net,
      schedule.map((r) => r.listMinor),
    );
    schedule = schedule.map((r, i) => ({ ...r, netMinor: parts[i]! }));
  }

  /* ------------------------------ billing schedule ------------------------ */
  const invoices = buildInvoices({
    annual,
    termMonths,
    net,
    frequency: input.adjust?.billing ?? "annual",
    periods,
    schedule,
  });

  const effective = net - rebate;
  const warnings: string[] = [];
  const topDiscount = stackBps(effectiveDiscountBps(input.adjust), scheduleDiscountBps);
  if (topDiscount > APPROVAL_DISCOUNT_BPS)
    warnings.push(
      `A ${topDiscount / 100}% discount needs approval (limit ${APPROVAL_DISCOUNT_BPS / 100}%).`,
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
    scheduledListMinor: scheduledList,
    ...(scheduleDiscountBps ? { scheduleDiscountBps } : {}),
    netTotalMinor: net,
    rebateMinor: rebate,
    effectiveNetTotalMinor: effective,
    costTotalMinor: costTotal,
    marginBps: marginBps(net, costTotal),
    effectiveMarginBps: marginBps(effective, costTotal),
    steps,
    schedule,
    ...(periods ? { periods } : {}),
    invoices,
    warnings,
    evaluation,
  };
}

/**
 * When the net total is invoiced. Each period's (or year's) net is spread evenly over its months and
 * the months are grouped into invoices, so the amounts always sum exactly to the net total.
 */
function buildInvoices(a: {
  annual: boolean;
  termMonths: number;
  net: number;
  frequency: "annual" | "quarterly";
  periods?: PeriodRow[];
  schedule: ScheduleRow[];
}): InvoiceRow[] {
  if (!a.annual || a.termMonths <= 0) return [{ label: "On order", month: 0, amountMinor: a.net }];
  const months: number[] = [];
  const spread = (amount: number, n: number) => months.push(...allocate(amount, Array(n).fill(1)));
  if (a.periods) for (const p of a.periods) spread(p.netMinor, p.months);
  else if (a.schedule.length) for (const r of a.schedule) spread(r.netMinor, 12);
  else spread(a.net, a.termMonths);
  const every = a.frequency === "quarterly" ? 3 : 12;
  const out: InvoiceRow[] = [];
  for (let m = 0, k = 0; m < a.termMonths; m += every, k++) {
    out.push({
      label: every === 12 ? `Year ${k + 1}` : `Y${Math.floor(k / 4) + 1} Q${(k % 4) + 1}`,
      month: m,
      amountMinor: months.slice(m, m + every).reduce((x, y) => x + y, 0),
    });
  }
  return out;
}
