import {
  LIMITS,
  newPerson,
  type Family,
  type PartnerKind,
  type Pedigree,
  type Person,
  type Source,
  type TreeData,
} from "./types";
import { buildGraph } from "./graph";

/**
 * Pure edit operations on a tree. Each returns a new tree (never mutates). The refusals here are
 * structural: unknown people, linking someone to themselves, limits. Which links the editor offers
 * is decided in eligibility.ts; plausibility of what is stored is reported by validateTree.
 */

export class OpError extends Error {}

const hex = () => {
  const b = new Uint8Array(5);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
};
export const newId = (prefix: "p" | "f" | "s", taken: Record<string, unknown>): string => {
  let id = `${prefix}_${hex()}`;
  while (taken[id]) id = `${prefix}_${hex()}`;
  return id;
};

const clone = (t: TreeData): TreeData => structuredClone(t);
const must = (t: TreeData, id: string) => {
  if (!t.people[id]) throw new OpError("That person no longer exists.");
};
const sameSet = (a: string[], b: string[]) =>
  a.length === b.length && a.every((x) => b.includes(x));
const blankFamily = (id: string, partners: string[]): Family => ({
  id,
  partners,
  kind: "unknown",
  ended: false,
  marriage: { date: "", place: "" },
  children: [],
});

function checkRoom(t: TreeData) {
  if (Object.keys(t.people).length >= LIMITS.people)
    throw new OpError(`This demo supports up to ${LIMITS.people} people.`);
}

export function addPerson(
  t: TreeData,
  draft: Partial<Person> = {},
): { tree: TreeData; id: string } {
  checkRoom(t);
  const next = clone(t);
  const id = newId("p", next.people);
  next.people[id] = newPerson(id, { ...draft, id });
  next.sample = false;
  return { tree: next, id };
}

export function updatePerson(
  t: TreeData,
  id: string,
  patch: Partial<Omit<Person, "id">>,
): TreeData {
  must(t, id);
  const next = clone(t);
  next.people[id] = { ...next.people[id]!, ...patch, id };
  if (patch.photo === undefined && "photo" in patch) delete next.people[id]!.photo;
  next.sample = false;
  return next;
}

/** Removes the person and every link to them. Families left with no partners and no children disappear. */
export function deletePerson(t: TreeData, id: string): TreeData {
  must(t, id);
  const next = clone(t);
  delete next.people[id];
  for (const f of Object.values(next.families)) {
    f.partners = f.partners.filter((p) => p !== id);
    f.children = f.children.filter((c) => c.personId !== id);
    if (!f.partners.length && !f.children.length) delete next.families[f.id];
  }
  next.sample = false;
  return next;
}

function familyOfExactly(t: TreeData, partners: string[]): Family | undefined {
  return Object.values(t.families).find((f) => sameSet(f.partners, partners));
}

/** Makes `childId` a child of `parentId` (alone, or together with `otherParentId`). */
export function addChild(
  t: TreeData,
  parentId: string,
  childId: string,
  opts: { otherParentId?: string; pedigree?: Pedigree } = {},
): TreeData {
  must(t, parentId);
  must(t, childId);
  if (opts.otherParentId) must(t, opts.otherParentId);
  if (parentId === childId || opts.otherParentId === childId)
    throw new OpError("A person cannot be their own parent.");
  const partners =
    opts.otherParentId && opts.otherParentId !== parentId
      ? [parentId, opts.otherParentId]
      : [parentId];
  const next = clone(t);
  let target = familyOfExactly(next, partners);
  if (!target) {
    const id = newId("f", next.families);
    target = next.families[id] = blankFamily(id, partners);
  }
  if (target.children.some((c) => c.personId === childId))
    throw new OpError("That person is already a child in this family.");
  if (target.children.length >= LIMITS.childrenPerFamily)
    throw new OpError("This family already has the maximum number of children.");
  target.children.push({ personId: childId, pedigree: opts.pedigree ?? "birth" });
  next.sample = false;
  return next;
}

/** Makes `parentId` a parent of `childId`. Joins a single-parent family of the same pedigree when there is one. */
export function addParent(
  t: TreeData,
  childId: string,
  parentId: string,
  pedigree: Pedigree = "birth",
): TreeData {
  must(t, childId);
  must(t, parentId);
  if (childId === parentId) throw new OpError("A person cannot be their own parent.");
  const next = clone(t);
  const existing = Object.values(next.families).find(
    (f) =>
      f.children.some((c) => c.personId === childId && c.pedigree === pedigree) &&
      f.partners.length < 2 &&
      !f.partners.includes(parentId),
  );
  if (existing) {
    existing.partners.push(parentId);
    next.sample = false;
    return next;
  }
  if (
    Object.values(next.families).some(
      (f) => f.partners.includes(parentId) && f.children.some((c) => c.personId === childId),
    )
  )
    throw new OpError("That person is already a parent of this person.");
  const id = newId("f", next.families);
  next.families[id] = {
    ...blankFamily(id, [parentId]),
    children: [{ personId: childId, pedigree }],
  };
  next.sample = false;
  return next;
}

export function addPartner(
  t: TreeData,
  aId: string,
  bId: string,
  opts: { kind?: PartnerKind; ended?: boolean } = {},
): TreeData {
  must(t, aId);
  must(t, bId);
  if (aId === bId) throw new OpError("A person cannot be their own partner.");
  if (familyOfExactly(t, [aId, bId])) throw new OpError("These two people are already partners.");
  const next = clone(t);
  // Prefer extending a one-parent family so existing children become shared children.
  let fam =
    Object.values(next.families).find((f) => sameSet(f.partners, [aId])) ??
    Object.values(next.families).find((f) => sameSet(f.partners, [bId]));
  if (fam) fam.partners = [aId, bId];
  else {
    const id = newId("f", next.families);
    fam = next.families[id] = blankFamily(id, [aId, bId]);
  }
  fam.kind = opts.kind ?? "married";
  fam.ended = opts.ended ?? false;
  next.sample = false;
  return next;
}

/** Makes `siblingId` a sibling of `personId` by adding them to the same birth families. */
export function addSibling(t: TreeData, personId: string, siblingId: string): TreeData {
  must(t, personId);
  must(t, siblingId);
  if (personId === siblingId) throw new OpError("A person cannot be their own sibling.");
  const next = clone(t);
  let families = Object.values(next.families).filter((f) =>
    f.children.some((c) => c.personId === personId && c.pedigree === "birth"),
  );
  if (!families.length) {
    const id = newId("f", next.families);
    next.families[id] = { ...blankFamily(id, []), children: [{ personId, pedigree: "birth" }] };
    families = [next.families[id]!];
  }
  let added = false;
  for (const f of families) {
    if (f.children.some((c) => c.personId === siblingId)) continue;
    if (f.children.length >= LIMITS.childrenPerFamily)
      throw new OpError("This family already has the maximum number of children.");
    f.children.push({ personId: siblingId, pedigree: "birth" });
    added = true;
  }
  if (!added) throw new OpError("These two people are already siblings.");
  next.sample = false;
  return next;
}

export function removeChildLink(t: TreeData, familyId: string, childId: string): TreeData {
  const next = clone(t);
  const f = next.families[familyId];
  if (!f) throw new OpError("That family no longer exists.");
  f.children = f.children.filter((c) => c.personId !== childId);
  if (!f.partners.length && !f.children.length) delete next.families[familyId];
  next.sample = false;
  return next;
}

export function removePartnerLink(t: TreeData, familyId: string, partnerId: string): TreeData {
  const next = clone(t);
  const f = next.families[familyId];
  if (!f) throw new OpError("That family no longer exists.");
  f.partners = f.partners.filter((p) => p !== partnerId);
  if (!f.partners.length && !f.children.length) delete next.families[familyId];
  next.sample = false;
  return next;
}

/**
 * Ends one parent-child link and nothing else. In a two-parent family the child moves to a family
 * of the other parent alone (same pedigree), so the other parent, the partnership and the
 * siblings' links stay as they were.
 */
export function removeParentLink(
  t: TreeData,
  familyId: string,
  childId: string,
  parentId: string,
): TreeData {
  const f = t.families[familyId];
  if (!f) throw new OpError("That family no longer exists.");
  const link = f.children.find((c) => c.personId === childId);
  if (!link || !f.partners.includes(parentId))
    throw new OpError("That parent link no longer exists.");
  const others = f.partners.filter((p) => p !== parentId);
  let next = removeChildLink(t, familyId, childId);
  const left = next.families[familyId];
  if (left && left.partners.length < 2 && !left.children.length) {
    next = clone(next);
    delete next.families[familyId];
  }
  if (others.length) {
    const fam = familyOfExactly(next, others);
    if (fam?.children.some((c) => c.personId === childId)) return next;
    next = fam
      ? (() => {
          const n = clone(next);
          n.families[fam.id]!.children.push({ personId: childId, pedigree: link.pedigree });
          return n;
        })()
      : (() => {
          const n = clone(next);
          const id = newId("f", n.families);
          n.families[id] = {
            ...blankFamily(id, others),
            children: [{ personId: childId, pedigree: link.pedigree }],
          };
          return n;
        })();
  }
  return next;
}

/**
 * Ends a partnership but keeps both people as parents of their children: each child stays in the
 * family with the partner and is also listed in a family of `personId` alone.
 */
export function removePartnership(t: TreeData, familyId: string, personId: string): TreeData {
  const f = t.families[familyId];
  if (!f || !f.partners.includes(personId) || f.partners.length < 2)
    throw new OpError("That partnership no longer exists.");
  let next = removePartnerLink(t, familyId, personId);
  if (!f.children.length) return next;
  next = clone(next);
  let own = familyOfExactly(next, [personId]);
  if (!own) {
    const id = newId("f", next.families);
    own = next.families[id] = blankFamily(id, [personId]);
  }
  for (const c of f.children)
    if (!own.children.some((k) => k.personId === c.personId)) own.children.push({ ...c });
  if (own.children.length > LIMITS.childrenPerFamily)
    throw new OpError("This family already has the maximum number of children.");
  return next;
}

/**
 * Ends a sibling link that was recorded without parents. Siblings who share a recorded parent stay
 * siblings until a parent link changes, so that case is refused with the reason.
 */
export function removeSibling(t: TreeData, personId: string, siblingId: string): TreeData {
  must(t, personId);
  must(t, siblingId);
  const shared = Object.values(t.families).filter(
    (f) =>
      f.children.some((c) => c.personId === personId) &&
      f.children.some((c) => c.personId === siblingId),
  );
  if (!shared.length) throw new OpError("These two people are not siblings.");
  if (shared.some((f) => f.partners.length))
    throw new OpError("They share a recorded parent. Remove that parent link to separate them.");
  let next = t;
  for (const f of shared) {
    next = removeChildLink(next, f.id, siblingId);
    const left = next.families[f.id];
    if (left && !left.partners.length && left.children.length < 2) {
      next = clone(next);
      delete next.families[f.id];
    }
  }
  return next;
}

/**
 * Siblings of a person: everyone who shares a parent or a sibling group with them. `half` is true
 * when both have recorded parents and they share only some of them.
 */
export function siblingsOf(t: TreeData, personId: string): Array<{ id: string; half: boolean }> {
  const g = buildGraph(t);
  const parents = (id: string) => new Set((g.parents.get(id) ?? []).map((p) => p.id));
  const mine = parents(personId);
  const ids = new Set<string>();
  for (const p of mine) for (const c of g.children.get(p) ?? []) ids.add(c.id);
  for (const fid of g.childOf.get(personId) ?? [])
    for (const c of t.families[fid]?.children ?? []) if (t.people[c.personId]) ids.add(c.personId);
  ids.delete(personId);
  return [...ids].map((id) => {
    const theirs = parents(id);
    const shared = [...mine].filter((p) => theirs.has(p)).length;
    return { id, half: shared > 0 && (shared < mine.size || shared < theirs.size) };
  });
}

/** True when the sibling link can be removed on its own: they share no recorded parent. */
export function siblingRemovable(t: TreeData, personId: string, siblingId: string): boolean {
  const g = buildGraph(t);
  const theirs = new Set((g.parents.get(siblingId) ?? []).map((p) => p.id));
  if ((g.parents.get(personId) ?? []).some((p) => theirs.has(p.id))) return false;
  return Object.values(t.families).some(
    (f) =>
      !f.partners.length &&
      f.children.some((c) => c.personId === personId) &&
      f.children.some((c) => c.personId === siblingId),
  );
}

export function updateFamily(
  t: TreeData,
  familyId: string,
  patch: Partial<Pick<Family, "kind" | "ended" | "marriage">>,
): TreeData {
  const next = clone(t);
  const f = next.families[familyId];
  if (!f) throw new OpError("That family no longer exists.");
  Object.assign(f, patch);
  next.sample = false;
  return next;
}

export function setChildPedigree(
  t: TreeData,
  familyId: string,
  childId: string,
  pedigree: Pedigree,
): TreeData {
  const next = clone(t);
  const c = next.families[familyId]?.children.find((k) => k.personId === childId);
  if (!c) throw new OpError("That child link no longer exists.");
  c.pedigree = pedigree;
  next.sample = false;
  return next;
}

/* ------------------------------- sources -------------------------------- */

export function addSource(
  t: TreeData,
  draft: Partial<Omit<Source, "id">> = {},
): { tree: TreeData; id: string } {
  if (Object.keys(t.sources).length >= LIMITS.sources)
    throw new OpError(`This demo supports up to ${LIMITS.sources} sources.`);
  const next = clone(t);
  const id = newId("s", next.sources);
  next.sources[id] = { id, title: "", kind: "secondary", note: "", ...draft };
  next.sample = false;
  return { tree: next, id };
}

export function updateSource(
  t: TreeData,
  id: string,
  patch: Partial<Omit<Source, "id">>,
): TreeData {
  if (!t.sources[id]) throw new OpError("That source no longer exists.");
  const next = clone(t);
  next.sources[id] = { ...next.sources[id]!, ...patch, id };
  next.sample = false;
  return next;
}

/** Deletes a source and clears every fact that cited it (the tier stays, so the audit flags it). */
export function deleteSource(t: TreeData, id: string): TreeData {
  if (!t.sources[id]) throw new OpError("That source no longer exists.");
  const next = clone(t);
  delete next.sources[id];
  for (const p of Object.values(next.people)) {
    if (p.birth.src === id) delete p.birth.src;
    if (p.death.src === id) delete p.death.src;
    if (p.noteSrc === id) delete p.noteSrc;
  }
  for (const f of Object.values(next.families)) if (f.marriage.src === id) delete f.marriage.src;
  next.sample = false;
  return next;
}

/** How many facts cite each source. */
export function sourceUsage(t: TreeData): Record<string, number> {
  const n: Record<string, number> = {};
  const bump = (id?: string) => {
    if (id) n[id] = (n[id] ?? 0) + 1;
  };
  for (const p of Object.values(t.people)) {
    bump(p.birth.src);
    bump(p.death.src);
    bump(p.noteSrc);
  }
  for (const f of Object.values(t.families)) bump(f.marriage.src);
  return n;
}
