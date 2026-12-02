import type { ContractStatus } from "./types";

/**
 * Contract state machine: Draft > In Review > Approved > Signed > Active.
 * Signed and Active are reached only through signing (milestone 5), never by a generic transition.
 */
const MANUAL: Record<ContractStatus, ContractStatus[]> = {
  draft: ["in_review"],
  in_review: ["draft", "approved"],
  approved: ["in_review"],
  signed: [],
  active: [],
};

export const STATUS_LABEL: Record<ContractStatus, string> = {
  draft: "Draft",
  in_review: "In Review",
  approved: "Approved",
  signed: "Signed",
  active: "Active",
};

export const canTransition = (from: ContractStatus, to: ContractStatus): boolean =>
  MANUAL[from].includes(to);
export const nextStatuses = (from: ContractStatus): ContractStatus[] => MANUAL[from];

/** Editing (text, suggestions, comments) is allowed only before approval. Signing locks it for good. */
export const isEditable = (s: ContractStatus): boolean => s === "draft" || s === "in_review";
export const isLocked = (s: ContractStatus): boolean => s === "signed" || s === "active";
