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
  /** Deal-desk changes on top of the catalog rules. */
  adjust?: PriceAdjust;
}

/** What a seller can change on a line. All amounts are basis points (100 = 1%). */
export interface PriceAdjust {
  /** Extra negotiated discount applied after catalog discounts. */
  discountBps?: number;
  discountReason?: string;
  /** Replaces the yearly renewal uplift on uplift products (the catalog cap still applies). */
  upliftAnnualBps?: number;
  /**
   * Replaces the share of full quantity (or price) on ramp products: one entry per ramp period
   * (contract years by default, or quarters or months when `rampPeriod` says so).
   */
  rampBps?: number[];
  /** How finely the ramp is set. Defaults to yearly. */
  rampPeriod?: RampPeriod;
  /** Extra discount per ramp period, after the line discount. One entry per period. */
  periodDiscountBps?: number[];
  /** How the line is invoiced. Defaults to annual. Does not change the price. */
  billing?: BillingFrequency;
}

export type RampPeriod = "monthly" | "quarterly" | "yearly";
export const RAMP_PERIOD_MONTHS: Record<RampPeriod, number> = {
  monthly: 1,
  quarterly: 3,
  yearly: 12,
};
export type BillingFrequency = "annual" | "quarterly";
export const MAX_PERIODS = 60;

/** One ramp period: its share of the commitment, list price, extra discount and net price. */
export interface PeriodRow {
  index: number;
  label: string;
  startMonth: number;
  months: number;
  qty: number;
  listMinor: number;
  discountBps: number;
  netMinor: number;
}

/** One invoice in the billing schedule. Amounts sum exactly to the net total. */
export interface InvoiceRow {
  label: string;
  /** Months after the start of the term. */
  month: number;
  amountMinor: number;
}

/** A manual discount above this needs approval; the price is still computed and flagged. */
export const APPROVAL_DISCOUNT_BPS = 2000;
/** The approval limit as copy shows it ("20%"), so no text repeats the number. */
export const APPROVAL_LIMIT_TEXT = `${APPROVAL_DISCOUNT_BPS / 100}%`;
export const MAX_MANUAL_DISCOUNT_BPS = 4000;
export const MAX_UPLIFT_BPS = 2000;
/** Each period of an edited ramp commits at least this share of the full quantity (or price). */
export const RAMP_FLOOR_BPS = 1000;

export type StepKind =
  "list" | "adder" | "ramp" | "uplift" | "volume" | "promo" | "discount" | "net" | "rebate";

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
  /**
   * List after the ramp or uplift schedule: what this term costs before any discount, and what savings
   * are measured from. A deal that edits the schedule below the catalog one keeps the catalog figure
   * here, so the shortfall reads as a saving. Equal to `grossListMinor` for products without a schedule. Lines stored before
   * this field existed lack it; read it with `listOf`.
   */
  scheduledListMinor?: number;
  /**
   * How far an edited ramp or uplift brings the price below the catalog schedule, as a discount in
   * basis points. It counts toward the approval limit. Absent when there is no shortfall.
   */
  scheduleDiscountBps?: number;
  netTotalMinor: number;
  rebateMinor: number;
  effectiveNetTotalMinor: number;
  costTotalMinor: number;
  marginBps: number | null;
  effectiveMarginBps: number | null;
  steps: TraceStep[];
  schedule: ScheduleRow[];
  /** Ramp products: the schedule by ramp period (year, quarter or month). */
  periods?: PeriodRow[];
  /** When each part of the net total is invoiced. */
  invoices?: InvoiceRow[];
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
