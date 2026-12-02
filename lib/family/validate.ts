import { parseDate } from "./dates";
import { buildGraph, peopleInCycles } from "./graph";
import { displayName, type TreeData } from "./types";

export type WarningCode =
  | "cycle"
  | "child_before_parent"
  | "parent_too_young"
  | "born_after_parent_death"
  | "death_before_birth"
  | "extra_birth_parents"
  | "partner_is_child";

export interface TreeWarning {
  code: WarningCode;
  personIds: string[];
  message: string;
}

const MIN_PARENT_AGE = 12;

/**
 * Plausibility checks. These are advisory: nothing here blocks an edit, because real family
 * records are messy and the user knows their data better than we do. Dates are approximate
 * free text, so only comparisons where both years are known are made.
 */
export function validateTree(data: TreeData): TreeWarning[] {
  const out: TreeWarning[] = [];
  const g = buildGraph(data);
  const name = (id: string) => displayName(data.people[id]!);
  const year = (id: string, k: "birth" | "death") => parseDate(data.people[id]![k].date).year;

  const cyc = peopleInCycles(data, g);
  if (cyc.length)
    out.push({
      code: "cycle",
      personIds: cyc,
      message: `${cyc.map(name).join(", ")} would be their own ancestor. The tree cannot be drawn for these people until a link is removed.`,
    });

  for (const id of Object.keys(data.people)) {
    const b = year(id, "birth");
    const d = year(id, "death");
    if (b !== null && d !== null && d < b)
      out.push({
        code: "death_before_birth",
        personIds: [id],
        message: `${name(id)} has a death year (${d}) before the birth year (${b}).`,
      });

    const birthParents = (g.parents.get(id) ?? []).filter((p) => p.pedigree === "birth");
    if (birthParents.length > 2)
      out.push({
        code: "extra_birth_parents",
        personIds: [id, ...birthParents.map((p) => p.id)],
        message: `${name(id)} has ${birthParents.length} birth parents listed.`,
      });

    for (const p of g.parents.get(id) ?? []) {
      if (p.pedigree === "step") continue;
      const pb = year(p.id, "birth");
      const pd = year(p.id, "death");
      if (b !== null && pb !== null) {
        if (b <= pb)
          out.push({
            code: "child_before_parent",
            personIds: [id, p.id],
            message: `${name(id)} (born ${b}) is not younger than parent ${name(p.id)} (born ${pb}).`,
          });
        else if (p.pedigree === "birth" && b - pb < MIN_PARENT_AGE)
          out.push({
            code: "parent_too_young",
            personIds: [id, p.id],
            message: `${name(p.id)} would be ${b - pb} years old at the birth of ${name(id)}.`,
          });
      }
      // A father can die up to ~9 months before the birth, so allow one year of slack for everyone.
      if (b !== null && pd !== null && b > pd + 1 && p.pedigree === "birth")
        out.push({
          code: "born_after_parent_death",
          personIds: [id, p.id],
          message: `${name(id)} (born ${b}) was born after ${name(p.id)} died (${pd}).`,
        });
    }
  }

  for (const f of Object.values(data.families)) {
    for (const c of f.children)
      if (f.partners.includes(c.personId))
        out.push({
          code: "partner_is_child",
          personIds: [c.personId],
          message: `${name(c.personId)} is listed as a partner and as a child in the same family.`,
        });
  }
  return out;
}
