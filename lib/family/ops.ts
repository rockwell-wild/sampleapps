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

/**
 * Pure edit operations on a tree. Each returns a new tree (never mutates). Nothing here blocks
 * "implausible" relationships; plausibility is reported separately by validateTree as warnings.
 * The only hard refusals are structural: unknown people, linking someone to themselves, limits.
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
