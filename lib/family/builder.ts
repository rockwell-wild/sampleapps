import { ancestorsOf, buildGraph } from "./graph";
import * as ops from "./ops";
import { displayName, type PartnerKind, type Pedigree, type TreeData } from "./types";

export type BuilderRelation = "parent" | "child" | "partner" | "sibling";

export interface BuilderInput {
  a: string;
  b: string;
  relation: BuilderRelation;
  pedigree: Pedigree;
  partnerKind: PartnerKind;
}

export interface BuilderPreview {
  /** Plain-language sentence of exactly what will be recorded. */
  sentence: string;
  /** Set when the link cannot or should not be made. */
  problem: string | null;
}

const noun = (r: BuilderRelation, pedigree: Pedigree, a: { sex: string }) => {
  const kind = pedigree === "birth" ? "" : `${pedigree} `;
  if (r === "parent")
    return `${kind}${a.sex === "M" ? "father" : a.sex === "F" ? "mother" : "parent"}`;
  if (r === "child")
    return `${kind}${a.sex === "M" ? "son" : a.sex === "F" ? "daughter" : "child"}`;
  if (r === "partner")
    return a.sex === "M" ? "husband or partner" : a.sex === "F" ? "wife or partner" : "partner";
  return a.sex === "M" ? "brother" : a.sex === "F" ? "sister" : "sibling";
};

/** What the builder would record, and why it cannot when that is the case. Pure: nothing is changed. */
export function previewRelation(t: TreeData, i: BuilderInput): BuilderPreview {
  const a = t.people[i.a];
  const b = t.people[i.b];
  if (!a || !b) return { sentence: "Choose two people.", problem: null };
  const sentence = `${displayName(a)} will be recorded as the ${noun(i.relation, i.pedigree, a)} of ${displayName(b)}.`;
  if (a.id === b.id) return { sentence, problem: "Choose two different people." };
  const g = buildGraph(t);
  const isAncestor = (anc: string, of: string) =>
    ancestorsOf(g, of, { includeStep: true }).has(anc);
  if (i.relation === "parent" && isAncestor(b.id, a.id))
    return {
      sentence,
      problem: `${displayName(b)} is already an ancestor of ${displayName(a)}, so this would make a loop.`,
    };
  if (i.relation === "child" && isAncestor(a.id, b.id))
    return {
      sentence,
      problem: `${displayName(a)} is already an ancestor of ${displayName(b)}, so this would make a loop.`,
    };
  if (i.relation === "partner" && (isAncestor(a.id, b.id) || isAncestor(b.id, a.id)))
    return { sentence, problem: "Partners cannot also be ancestor and descendant of each other." };
  return { sentence, problem: null };
}

/** Applies the relation through the same pure operations the rest of the editor uses. Throws OpError on conflicts. */
export function applyRelation(t: TreeData, i: BuilderInput): TreeData {
  const p = previewRelation(t, i);
  if (p.problem) throw new ops.OpError(p.problem);
  switch (i.relation) {
    case "parent":
      return ops.addParent(t, i.b, i.a, i.pedigree);
    case "child":
      return ops.addChild(t, i.b, i.a, { pedigree: i.pedigree });
    case "partner":
      return ops.addPartner(t, i.a, i.b, { kind: i.partnerKind });
    case "sibling":
      return ops.addSibling(t, i.b, i.a);
  }
}
