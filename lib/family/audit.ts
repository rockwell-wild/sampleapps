import { displayName, TIERS, type Person, type TreeData } from "./types";

export type AuditCode =
  "unknown_source" | "confirmed_secondary" | "tier_without_source" | "living_with_death";

export interface AuditIssue {
  code: AuditCode;
  message: string;
  personIds: string[];
}

interface Fact {
  label: string;
  conf?: string;
  src?: string;
  personIds: string[];
  who: string;
}

/**
 * Integrity checks for the research layer (confidence tiers and sources). Advice only: nothing is
 * blocked, because a half-finished tree is normal.
 *  - a fact cannot point at a source that is not in the catalog
 *  - a fact backed only by a secondary source can never be "confirmed"
 *  - a tier without any source is flagged
 *  - a person marked living must not have a death date
 */
export function auditSources(t: TreeData): AuditIssue[] {
  const out: AuditIssue[] = [];
  const facts: Fact[] = [];
  for (const p of Object.values(t.people)) {
    const who = displayName(p);
    facts.push(
      { label: "birth", ...pick(p.birth), personIds: [p.id], who },
      { label: "death", ...pick(p.death), personIds: [p.id], who },
      { label: "notes", conf: p.noteConf, src: p.noteSrc, personIds: [p.id], who },
    );
    if (p.living && p.death.date.trim())
      out.push({
        code: "living_with_death",
        message: `${who} is marked living but has a death date.`,
        personIds: [p.id],
      });
  }
  for (const f of Object.values(t.families)) {
    const names = f.partners.map((id) => t.people[id]).filter((p): p is Person => !!p);
    facts.push({
      label: "marriage",
      ...pick(f.marriage),
      personIds: names.map((p) => p.id),
      who: names.map(displayName).join(" and ") || "A family",
    });
  }
  for (const f of facts) {
    if (!f.conf && !f.src) continue;
    const src = f.src ? t.sources[f.src] : undefined;
    if (f.src && !src)
      out.push({
        code: "unknown_source",
        message: `${f.who}: the ${f.label} cites a source that is not in the catalog.`,
        personIds: f.personIds,
      });
    if (f.conf === "confirmed" && src?.kind === "secondary")
      out.push({
        code: "confirmed_secondary",
        message: `${f.who}: the ${f.label} is marked confirmed but only cites a secondary source ("${src.title}").`,
        personIds: f.personIds,
      });
    if (f.conf && !f.src)
      out.push({
        code: "tier_without_source",
        message: `${f.who}: the ${f.label} has a confidence tier but no source.`,
        personIds: f.personIds,
      });
  }
  return out;
}

const pick = (e: { conf?: string; src?: string }) => ({ conf: e.conf, src: e.src });

/** Tier rank for sorting and display (confirmed strongest). */
export const tierRank = (t: string | undefined): number =>
  t ? TIERS.indexOf(t as never) : TIERS.length;
