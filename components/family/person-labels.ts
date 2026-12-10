import type { Pedigree, Sex } from "@/lib/family/types";
import type { RelationKind } from "@/lib/family/eligibility";

/** Labels the person panel and its parts share. */

export const SEX_LABEL: Record<Sex, string> = {
  M: "Male",
  F: "Female",
  U: "Unknown / not specified",
};
export type Kind = RelationKind;
export const KIND_LABEL: Record<Kind, string> = {
  parent: "Parent",
  partner: "Partner",
  child: "Child",
  sibling: "Sibling",
};
export const PEDIGREE_LABEL: Record<Pedigree, string> = {
  birth: "Birth",
  adopted: "Adopted",
  foster: "Foster",
  step: "Step",
};
