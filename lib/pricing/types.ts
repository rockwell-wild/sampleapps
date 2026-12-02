import type { CustomerType } from "@/lib/catalog/types";
import type { Currency } from "@/lib/money";
import type { EvalResult, Selection, Violation } from "@/lib/rules";

export interface PriceInput {
  qty: number;
  /** Months. Ignored (treated as 0) for one-time products. */
  termMonths: number;
  selection?: Selection;
  customerType?: CustomerType;
  /** ISO date (YYYY-MM-DD) used to evaluate promotion windows. Injected, never read from the clock. */
  asOf: string;
}

export type StepKind = "list" | "adder" | "ramp" | "uplift" | "volume" | "promo" | "net" | "rebate";

/** One adjustment in the price trace. Skipped adjustments are recorded too (applied: false). */
export interface TraceStep {
  id: string;
  kind: StepKind;
  label: string;
  /** Why this step did or did not apply. */
  reason: string;
  /** Signed change to the running total. 0 when not applied or for the net marker. */
  deltaMinor: number;
  /** Running total after this step. */
  runningMinor: number;
  /** Margin vs total cost at the running total, in bps. Null when running <= 0. */
  marginBps: number | null;
  applied: boolean;
}

export interface ScheduleRow {
  year: number;
  qty: number;
  unitListMinor: number;
  /** Pre-discount amount for the year (after ramp or uplift). */
  listMinor: number;
  /** Net amount allocated to the year (largest remainder; sums exactly to the net total). */
  netMinor: number;
  /** True when the uplift cap limited this year's increase. */
  capped: boolean;
}

export interface PricedLine {
  ok: true;
  productId: string;
  currency: Currency;
  qty: number;
  termMonths: number;
  /** Normalized selection (includes auto-included options) for configurable products. */
  selection?: Record<string, string[]>;
  /** List plus adders, before ramp/uplift and discounts. */
  grossListMinor: number;
  netTotalMinor: number;
  rebateMinor: number;
  effectiveNetTotalMinor: number;
  costTotalMinor: number;
  marginBps: number | null;
  effectiveMarginBps: number | null;
  steps: TraceStep[];
  schedule: ScheduleRow[];
  warnings: string[];
  evaluation?: EvalResult;
}

export interface PriceError {
  ok: false;
  errors: string[];
  violations: Violation[];
  evaluation?: EvalResult;
}

export type PriceResult = PricedLine | PriceError;
