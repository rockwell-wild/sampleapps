import type { FieldChange } from "@/lib/history";
import { LINK_KINDS, type LinkKind } from "@/lib/tasks/types";

/** An obligation can hang off any of these records, or off nothing. */
export { LINK_KINDS };
export type { LinkKind };

export const OBLIGATION_TYPES = [
  "deliverable",
  "payment",
  "reporting",
  "renewal",
  "compliance",
  "sla",
  "notice",
  "other",
] as const;
export type ObligationType = (typeof OBLIGATION_TYPES)[number];

export const OBLIGATION_STATUSES = ["open", "in_progress", "blocked", "done", "waived"] as const;
export type ObligationStatus = (typeof OBLIGATION_STATUSES)[number];

export const PRIORITIES = ["low", "normal", "high"] as const;
export type Priority = (typeof PRIORITIES)[number];

/** Demo roles. Obligations are routed to a team, not a login. */
export const OWNERS = [
  "Account manager",
  "Legal",
  "Finance",
  "Customer success",
  "Deal desk",
] as const;
export type Owner = (typeof OWNERS)[number];

export const TYPE_LABEL: Record<ObligationType, string> = {
  deliverable: "Deliverable",
  payment: "Payment",
  reporting: "Reporting",
  renewal: "Renewal",
  compliance: "Compliance",
  sla: "SLA",
  notice: "Notice",
  other: "Other",
};

export const STATUS_LABEL: Record<ObligationStatus, string> = {
  open: "Open",
  in_progress: "In progress",
  blocked: "Blocked",
  done: "Done",
  waived: "Waived",
};

export const PRIORITY_LABEL: Record<Priority, string> = {
  low: "Low",
  normal: "Normal",
  high: "High",
};

export interface ObligationLink {
  kind: LinkKind;
  id: string;
}

/** Where an obligation came from. Flows and contract signing fill this in from PR to PR. */
export type ObligationSource = "manual" | "contract" | "flow";

/** Stored per session. */
export interface Obligation {
  id: string;
  /** OBL-0001, stable for the life of the record. */
  number: string;
  title: string;
  description: string;
  type: ObligationType;
  status: ObligationStatus;
  priority: Priority;
  owner: Owner;
  /** ISO date (YYYY-MM-DD) or null. */
  dueDate: string | null;
  link: ObligationLink | null;
  source: ObligationSource;
  completionNote: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  /** Field level change history, oldest first. */
  history?: FieldChange[];
}

/** An obligation as shown: the stored fields, the derived flags and the linked record's label and URL. */
export interface ObligationItem extends Omit<Obligation, "link"> {
  overdue: boolean;
  /** Whole days until due (negative when late), null without a due date or once closed. */
  daysToDue: number | null;
  link: (ObligationLink & { label: string; href: string }) | null;
}

export const MAX_OBLIGATIONS = 100;

export const isClosed = (s: ObligationStatus) => s === "done" || s === "waived";

/** Overdue is derived, never stored: a due date in the past on an obligation that is still live. */
export function dueInfo(
  o: Pick<Obligation, "status" | "dueDate">,
  today: string,
): { overdue: boolean; daysToDue: number | null } {
  if (isClosed(o.status) || !o.dueDate) return { overdue: false, daysToDue: null };
  const days = Math.round(
    (Date.parse(`${o.dueDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000,
  );
  return { overdue: days < 0, daysToDue: days };
}
