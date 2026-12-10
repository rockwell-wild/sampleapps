import { parseDate } from "./dates";
import { ancestorsOf, buildGraph, descendantsOf, type Graph } from "./graph";
import { displayName, type Pedigree, type Person, type TreeData } from "./types";

/**
 * Which relationships can be recorded. The editor offers only links that can be true: a parent
 * born after the child, someone who would become their own ancestor, or a link that already exists
 * is shown as unavailable with the reason. Imports and later date edits can still produce
 * implausible data; validateTree reports that as warnings.
 *
 * Dates are free text. A date marked approximate ("about 1950", "before 1900", a range) is read
 * as up to ten years either side, and a rule blocks only when it fails for every reading, so an
 * uncertain date never locks someone out.
 */

export type RelationKind = "parent" | "child" | "partner" | "sibling";

/** Youngest a birth parent can plausibly be, the same threshold validateTree warns on. */
export const MIN_PARENT_AGE = 12;
const SLACK = 10;

type Life = Pick<Person, "birth" | "death">;
interface Range {
  min: number;
  max: number;
  /** The year as written, for messages. */
  year: number;
}

function range(date: string): Range | null {
  const p = parseDate(date);
  if (p.year === null) return null;
  const s = p.approx ? SLACK : 0;
  return { min: p.year - s, max: p.year + s, year: p.year };
}

/**
 * Why `parent` cannot be the parent of `child` by dates alone, as a phrase about the parent, or
 * null. `childName` names the child in the phrase.
 */
function parentDates(parent: Life, child: Life, pedigree: Pedigree, childName: string) {
  const pb = range(parent.birth.date);
  const cb = range(child.birth.date);
  const pd = range(parent.death.date);
  if (pb && cb && pb.min >= cb.max)
    return pb.min > cb.max
      ? `was born after ${childName}`
      : `was born the same year as ${childName}`;
  if (pedigree === "birth" && pb && cb && cb.max - pb.min < MIN_PARENT_AGE)
    return `would have been ${cb.year - pb.year} when ${childName} was born`;
  // A father can die up to nine months before the birth, so allow a year.
  if (pedigree === "birth" && pd && cb && cb.min > pd.max + 1)
    return `died before ${childName} was born`;
  return null;
}

/** The same rules, phrased about the child. */
function childDates(parent: Life, child: Life, pedigree: Pedigree, parentName: string) {
  const pb = range(parent.birth.date);
  const cb = range(child.birth.date);
  const pd = range(parent.death.date);
  if (pb && cb && pb.min >= cb.max)
    return pb.min > cb.max
      ? `was born before ${parentName}`
      : `was born the same year as ${parentName}`;
  if (pedigree === "birth" && pb && cb && cb.max - pb.min < MIN_PARENT_AGE)
    return `was born when ${parentName} was ${cb.year - pb.year}`;
  if (pedigree === "birth" && pd && cb && cb.min > pd.max + 1)
    return `was born after ${parentName} died`;
  return null;
}

function partnerDates(a: Life, b: Life, bName: string) {
  const ab = range(a.birth.date);
  const ad = range(a.death.date);
  const bb = range(b.birth.date);
  const bd = range(b.death.date);
  if (ad && bb && ad.max < bb.min) return `died before ${bName} was born`;
  if (ab && bd && ab.min > bd.max) return `was born after ${bName} died`;
  return null;
}

/**
 * Why someone with these dates cannot be recorded as the `kind` of `person`, as a phrase about
 * them ("was born after Pell Quillfeather"), or null. Dates only: used for a person not yet in the
 * tree as well as for existing ones.
 */
export function datesIssue(
  person: Pick<Person, "given" | "surname" | "birth" | "death">,
  other: Life,
  kind: RelationKind,
  pedigree: Pedigree = "birth",
): string | null {
  const name = displayName(person);
  if (kind === "parent") return parentDates(other, person, pedigree, name);
  if (kind === "child") return childDates(person, other, pedigree, name);
  if (kind === "partner") return partnerDates(other, person, name);
  return null;
}

const birthParents = (g: Graph, id: string) =>
  (g.parents.get(id) ?? []).filter((p) => p.pedigree === "birth");

/**
 * Why `candidateId` cannot be recorded as the `kind` of `personId`, as a phrase about the
 * candidate, or null when it can. For a child with a chosen other parent, the child must also fit
 * that parent's dates.
 */
export function relationIssue(
  t: TreeData,
  personId: string,
  candidateId: string,
  kind: RelationKind,
  opts: { pedigree?: Pedigree; otherParentId?: string; graph?: Graph } = {},
): string | null {
  const person = t.people[personId];
  const cand = t.people[candidateId];
  if (!person || !cand) return "is not in the tree";
  if (personId === candidateId) return "is the same person";
  const pedigree = opts.pedigree ?? "birth";
  const g = opts.graph ?? buildGraph(t);
  const name = displayName(person);
  const isAncestor = ancestorsOf(g, personId, { includeStep: true }).has(candidateId);
  const isDescendant = descendantsOf(g, personId, { includeStep: true }).has(candidateId);
  const isPartner = (g.partners.get(personId) ?? []).some((p) => p.id === candidateId);

  switch (kind) {
    case "parent":
      if ((g.parents.get(personId) ?? []).some((p) => p.id === candidateId))
        return `is already a parent of ${name}`;
      if (isDescendant) return `is a descendant of ${name}, so this would make a loop`;
      if (isPartner) return `is the partner of ${name}`;
      if (pedigree === "birth" && birthParents(g, personId).length >= 2)
        return `cannot be added: ${name} already has two birth parents`;
      break;
    case "child":
      if ((g.children.get(personId) ?? []).some((c) => c.id === candidateId))
        return `is already a child of ${name}`;
      if (isAncestor) return `is an ancestor of ${name}, so this would make a loop`;
      if (isPartner) return `is the partner of ${name}`;
      if (pedigree === "birth") {
        const adding = [personId, opts.otherParentId].filter(Boolean) as string[];
        const kept = birthParents(g, candidateId).filter((p) => !adding.includes(p.id)).length;
        if (kept + adding.length > 2)
          return kept === 1
            ? "already has a birth parent outside this family"
            : "already has two birth parents";
      }
      break;
    case "partner":
      if (isPartner) return `is already the partner of ${name}`;
      if (isAncestor) return `is an ancestor of ${name}`;
      if (isDescendant) return `is a descendant of ${name}`;
      break;
    case "sibling": {
      const mine = new Set(g.childOf.get(personId) ?? []);
      if ((g.childOf.get(candidateId) ?? []).some((f) => mine.has(f)))
        return `is already a sibling of ${name}`;
      if (isAncestor) return `is an ancestor of ${name}`;
      if (isDescendant) return `is a descendant of ${name}`;
      break;
    }
  }
  const byDates = datesIssue(person, cand, kind, pedigree);
  if (byDates) return byDates;
  if (kind === "child" && opts.otherParentId && t.people[opts.otherParentId]) {
    const other = t.people[opts.otherParentId];
    return datesIssue(other, cand, "child", pedigree);
  }
  return null;
}

export interface Candidate {
  id: string;
  /** Why this person cannot be chosen, or null. */
  issue: string | null;
  /** True for people the tree suggests: a partner of a parent, or a partner's child. */
  suggested: boolean;
}

/** Everyone else in the tree as a candidate for `kind` of `personId`: suggested first, then by name. */
export function candidatesFor(
  t: TreeData,
  personId: string,
  kind: RelationKind,
  opts: { pedigree?: Pedigree; otherParentId?: string } = {},
): Candidate[] {
  const g = buildGraph(t);
  const suggested = new Set<string>();
  if (kind === "parent")
    for (const p of g.parents.get(personId) ?? [])
      for (const q of g.partners.get(p.id) ?? []) suggested.add(q.id);
  if (kind === "child") {
    const partners = opts.otherParentId
      ? [opts.otherParentId]
      : (g.partners.get(personId) ?? []).map((p) => p.id);
    for (const p of partners) for (const c of g.children.get(p) ?? []) suggested.add(c.id);
  }
  return Object.values(t.people)
    .filter((p) => p.id !== personId)
    .map((p) => {
      const issue = relationIssue(t, personId, p.id, kind, { ...opts, graph: g });
      return { id: p.id, issue, suggested: !issue && suggested.has(p.id) };
    })
    .sort(
      (a, b) =>
        Number(b.suggested) - Number(a.suggested) ||
        displayName(t.people[a.id]!).localeCompare(displayName(t.people[b.id]!)),
    );
}

/**
 * A reason no one can be added as this kind of relative right now, as a full sentence, or null.
 * The form shows it instead of a list where every choice is unavailable.
 */
export function formIssue(
  t: TreeData,
  personId: string,
  kind: RelationKind,
  pedigree: Pedigree = "birth",
): string | null {
  const person = t.people[personId];
  if (!person) return null;
  if (
    kind === "parent" &&
    pedigree === "birth" &&
    birthParents(buildGraph(t), personId).length >= 2
  )
    return `${displayName(person)} already has two birth parents. Choose adopted or foster, or remove a parent first.`;
  return null;
}
