import { ancestorsOf, buildGraph, type Graph } from "./graph";
import { displayName, type Sex, type TreeData } from "./types";

export interface RelationshipResult {
  /** "Ana is Ben's second cousin once removed." */
  sentence: string;
  /** Short label for B relative to A: "second cousin once removed". */
  label: string;
  /** Closest common ancestors, if the relation is by blood. */
  commonAncestors: string[];
  kind: "self" | "blood" | "partner" | "step" | "in-law" | "none";
}

const ORD = [
  "",
  "first",
  "second",
  "third",
  "fourth",
  "fifth",
  "sixth",
  "seventh",
  "eighth",
  "ninth",
  "tenth",
];
const ordinal = (n: number) => ORD[n] ?? `${n}th`;
const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);
const pick = (sex: Sex, m: string, f: string, u: string) => (sex === "M" ? m : sex === "F" ? f : u);

function greats(n: number): string {
  return n <= 0 ? "" : n === 1 ? "great-" : n === 2 ? "great-great-" : `${n}x great-`;
}

/** Label for "B is A's ___" given distances a (A to the common ancestor) and b (B to it). */
export function bloodLabel(a: number, b: number, sexB: Sex, half: boolean): string {
  const h = half ? "half-" : "";
  if (a === 0 && b === 0) return "same person";
  if (b === 0) {
    // B is A's ancestor.
    if (a === 1) return pick(sexB, "father", "mother", "parent");
    const base = pick(sexB, "grandfather", "grandmother", "grandparent");
    return greats(a - 2) + base;
  }
  if (a === 0) {
    if (b === 1) return pick(sexB, "son", "daughter", "child");
    return greats(b - 2) + pick(sexB, "grandson", "granddaughter", "grandchild");
  }
  if (a === 1 && b === 1) return h + pick(sexB, "brother", "sister", "sibling");
  if (a === 1) return h + greats(b - 2) + pick(sexB, "nephew", "niece", "nibling");
  if (b === 1) {
    if (sexB === "U")
      return `${h}sibling of a ${a === 2 ? "parent" : `${greats(a - 3)}grandparent`}`;
    return h + greats(a - 2) + pick(sexB, "uncle", "aunt", "");
  }
  const degree = Math.min(a, b) - 1;
  const removed = Math.abs(a - b);
  return `${h}${ordinal(degree)} cousin${removed ? ` ${times(removed)} removed` : ""}`;
}

function blood(
  data: TreeData,
  g: Graph,
  aId: string,
  bId: string,
): { label: string; common: string[] } | null {
  const A = ancestorsOf(g, aId);
  A.set(aId, 0);
  const B = ancestorsOf(g, bId);
  B.set(bId, 0);
  let best = Infinity;
  for (const [id, da] of A) {
    const db = B.get(id);
    if (db !== undefined) best = Math.min(best, da + db);
  }
  if (best === Infinity) return null;
  const common = [...A.keys()].filter((id) => B.has(id) && A.get(id)! + B.get(id)! === best);
  const first = common[0]!;
  const a = A.get(first)!;
  const b = B.get(first)!;
  // Half relation: the closest common ancestors are a single person rather than a couple.
  const half = common.length === 1 && a > 0 && b > 0;
  return { label: bloodLabel(a, b, data.people[bId]!.sex, half), common };
}

export function findRelationship(
  data: TreeData,
  aId: string,
  bId: string,
  graph: Graph = buildGraph(data),
): RelationshipResult | null {
  const pa = data.people[aId];
  const pb = data.people[bId];
  if (!pa || !pb) return null;
  const A = displayName(pa);
  const B = displayName(pb);
  const mk = (
    label: string,
    kind: RelationshipResult["kind"],
    common: string[] = [],
  ): RelationshipResult => ({
    label,
    kind,
    commonAncestors: common,
    sentence:
      kind === "none"
        ? `No family connection found between ${A} and ${B} in this tree.`
        : kind === "self"
          ? `${A} and ${B} are the same person.`
          : `${B} is ${A}'s ${label}.`,
  });

  if (aId === bId) return mk("same person", "self");

  const b = blood(data, graph, aId, bId);
  if (b) return mk(b.label, "blood", b.common);

  const link = graph.partners.get(aId)?.find((p) => p.id === bId);
  if (link)
    return mk(
      link.ended
        ? pick(pb.sex, "ex-husband", "ex-wife", "ex-partner")
        : link.kind === "married"
          ? pick(pb.sex, "husband", "wife", "spouse")
          : "partner",
      "partner",
    );

  const stepP = graph.parents.get(aId)?.find((p) => p.id === bId && p.pedigree === "step");
  if (stepP) return mk(pick(pb.sex, "stepfather", "stepmother", "stepparent"), "step");
  const stepC = graph.children.get(aId)?.find((c) => c.id === bId && c.pedigree === "step");
  if (stepC) return mk(pick(pb.sex, "stepson", "stepdaughter", "stepchild"), "step");

  // Derived step relations: a partner's child who is not also yours, or your parent's partner.
  const ownChild = (parent: string, child: string) =>
    graph.children.get(parent)?.some((c) => c.id === child && c.pedigree !== "step");
  for (const p of graph.partners.get(aId) ?? []) {
    if (ownChild(p.id, bId) && !ownChild(aId, bId))
      return mk(pick(pb.sex, "stepson", "stepdaughter", "stepchild"), "step");
  }
  for (const p of graph.partners.get(bId) ?? []) {
    if (ownChild(p.id, aId) && !ownChild(bId, aId))
      return mk(pick(pb.sex, "stepfather", "stepmother", "stepparent"), "step");
  }

  // In-laws: B is a blood relative of A's partner, or B's partner is a blood relative of A.
  for (const p of graph.partners.get(aId) ?? []) {
    const r = blood(data, graph, p.id, bId);
    if (r)
      return mk(
        `${r.label} of ${A}'s ${data.people[p.id]!.sex === "U" ? "partner" : pick(data.people[p.id]!.sex, "husband", "wife", "partner")} (in-law)`,
        "in-law",
        r.common,
      );
  }
  for (const p of graph.partners.get(bId) ?? []) {
    const r = blood(data, graph, aId, p.id);
    if (r) return mk(`spouse or partner of ${A}'s ${r.label} (in-law)`, "in-law", r.common);
  }
  return mk("", "none");
}
