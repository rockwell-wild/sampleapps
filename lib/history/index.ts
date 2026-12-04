import type { Account } from "@/lib/accounts/schema";
import { STATUS_LABEL, TYPE_LABEL, type Obligation } from "@/lib/obligations/types";
import type { Order, OrderLine } from "@/lib/orders/types";

/** One field that changed on a record: what, from what, to what, when, and by whom. */
export interface FieldChange {
  at: string;
  field: string;
  from: string | null;
  to: string | null;
  by: "You" | "Assistant" | "Flow";
}

export const MAX_HISTORY = 60;
/** More than this many lines changed the same way are summarized as one entry. */
const SUMMARIZE_OVER = 4;

export type TrackedKind = "account" | "order" | "obligation";
export const TRACKED: readonly string[] = ["account", "order", "obligation"];

const str = (v: unknown): string | null =>
  v === undefined || v === null || v === "" ? null : String(v);
const pctBps = (v: unknown): string | null =>
  typeof v === "number" ? `${(v / 100).toFixed(v % 100 === 0 ? 0 : 1)}%` : null;
const ramp = (v: unknown): string | null =>
  Array.isArray(v) && v.length
    ? v.map((b) => `${(Number(b) / 100).toFixed(0)}%`).join(" / ")
    : null;

type Spec<T> = Array<{ label: string; get: (r: T) => string | null }>;

const ACCOUNT: Spec<Account> = [
  { label: "Company name", get: (a) => str(a.name) },
  { label: "Industry", get: (a) => str(a.industry) },
  { label: "Address line 1", get: (a) => str(a.address?.line1) },
  { label: "City", get: (a) => str(a.address?.city) },
  { label: "Region", get: (a) => str(a.address?.region) },
  { label: "Postal code", get: (a) => str(a.address?.postalCode) },
  { label: "Country", get: (a) => str(a.address?.country) },
  { label: "Billing contact", get: (a) => str(a.billingContact?.name) },
  { label: "Billing email", get: (a) => str(a.billingContact?.email) },
  { label: "Billing phone", get: (a) => str(a.billingContact?.phone) },
  { label: "Payment terms", get: (a) => str(a.paymentTerms) },
  { label: "Currency", get: (a) => str(a.currency) },
  { label: "Customer type", get: (a) => str(a.customerType) },
];

const OBLIGATION: Spec<Obligation> = [
  { label: "Title", get: (o) => str(o.title) },
  { label: "Details", get: (o) => str(o.description) },
  { label: "Type", get: (o) => str(TYPE_LABEL[o.type]) },
  { label: "Status", get: (o) => str(STATUS_LABEL[o.status]) },
  { label: "Priority", get: (o) => str(o.priority) },
  { label: "Owner", get: (o) => str(o.owner) },
  { label: "Due date", get: (o) => str(o.dueDate) },
  { label: "Completion note", get: (o) => str(o.completionNote) },
];

const LINE_FIELDS: Spec<OrderLine> = [
  { label: "Quantity", get: (l) => str(l.qty) },
  { label: "Term (months)", get: (l) => str(l.termMonths) },
  { label: "Discount", get: (l) => pctBps(l.adjust?.discountBps) },
  { label: "Discount reason", get: (l) => str(l.adjust?.discountReason) },
  { label: "Renewal uplift", get: (l) => pctBps(l.adjust?.upliftAnnualBps) },
  { label: "Ramp", get: (l) => ramp(l.adjust?.rampBps) },
  { label: "Ramp periods", get: (l) => str(l.adjust?.rampPeriod) },
  {
    label: "Period discounts",
    get: (l) =>
      l.adjust?.periodDiscountBps?.some((b) => b > 0)
        ? l.adjust.periodDiscountBps.map((b) => `${b / 100}%`).join(" / ")
        : null,
  },
  { label: "Billing", get: (l) => str(l.adjust?.billing) },
];

function diffSpec<T>(
  spec: Spec<T>,
  before: T,
  after: T,
  prefix = "",
): Array<[string, string | null, string | null]> {
  const out: Array<[string, string | null, string | null]> = [];
  for (const f of spec) {
    const a = f.get(before);
    const b = f.get(after);
    if (a !== b) out.push([`${prefix}${f.label}`, a, b]);
  }
  return out;
}

function diffOrder(before: Order, after: Order): Array<[string, string | null, string | null]> {
  const out: Array<[string, string | null, string | null]> = [];
  if (before.status !== after.status) out.push(["Status", before.status, after.status]);
  const old = new Map(before.lines.map((l) => [l.id, l]));
  const now = new Map(after.lines.map((l) => [l.id, l]));
  const added = after.lines.filter((l) => !old.has(l.id));
  const removed = before.lines.filter((l) => !now.has(l.id));
  if (added.length > SUMMARIZE_OVER) out.push([`${added.length} lines added`, null, null]);
  else for (const l of added) out.push(["Line added", null, `${l.productName}, qty ${l.qty}`]);
  if (removed.length > SUMMARIZE_OVER) out.push([`${removed.length} lines removed`, null, null]);
  else for (const l of removed) out.push(["Line removed", `${l.productName}, qty ${l.qty}`, null]);

  // per-line field changes, grouped by field so a bulk edit is one entry
  const byField = new Map<
    string,
    Array<{ name: string; from: string | null; to: string | null }>
  >();
  for (const l of after.lines) {
    const prev = old.get(l.id);
    if (!prev) continue;
    for (const [label, from, to] of diffSpec(LINE_FIELDS, prev, l))
      byField.set(label, [...(byField.get(label) ?? []), { name: l.productName, from, to }]);
  }
  for (const [label, rows] of byField) {
    if (rows.length > SUMMARIZE_OVER) {
      const tos = new Set(rows.map((r) => r.to));
      out.push([
        `${label} (${rows.length} lines)`,
        "various",
        tos.size === 1 ? [...tos][0]! : "various",
      ]);
    } else for (const r of rows) out.push([`${r.name}: ${label}`, r.from, r.to]);
  }
  return out;
}

/** What changed between two versions of a tracked record, as field level entries. */
export function diffRecord(
  kind: TrackedKind,
  before: unknown,
  after: unknown,
  by: FieldChange["by"],
  at: string,
): FieldChange[] {
  const rows =
    kind === "account"
      ? diffSpec(ACCOUNT, before as Account, after as Account)
      : kind === "obligation"
        ? diffSpec(OBLIGATION, before as Obligation, after as Obligation)
        : diffOrder(before as Order, after as Order);
  return rows.map(([field, from, to]) => ({ at, field, from, to, by }));
}

/** Oldest first, newest kept when over the cap. */
export const appendHistory = (
  prior: FieldChange[] | undefined,
  add: FieldChange[],
): FieldChange[] => [...(prior ?? []), ...add].slice(-MAX_HISTORY);
