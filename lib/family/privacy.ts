import type { Person, TreeData } from "./types";

/**
 * People marked living keep only their name, sex and the living flag in anything shown or shared.
 * The full record stays in this browser so the flag can be removed later.
 */
export function redactPerson(p: Person): Person {
  if (!p.living) return p;
  return {
    id: p.id,
    given: p.given,
    surname: p.surname,
    sex: p.sex,
    living: true,
    birth: { date: "", place: "" },
    death: { date: "", place: "" },
    notes: "",
  };
}

/** A copy of the tree safe to display and export: living people carry no dates, places, notes, photo or log. */
export function redactLiving(t: TreeData): TreeData {
  if (!Object.values(t.people).some((p) => p.living)) return t;
  const people: TreeData["people"] = {};
  for (const [id, p] of Object.entries(t.people)) people[id] = redactPerson(p);
  return { ...t, people };
}

export const livingCount = (t: TreeData): number =>
  Object.values(t.people).filter((p) => p.living).length;
