/**
 * Dates are free text (genealogy is full of "about 1850" and "between 1920 and 1925"). We extract a
 * sortable year and whether the date is approximate, and never reject what the user typed.
 */

export interface ParsedDate {
  year: number | null;
  approx: boolean;
}

const APPROX =
  /\b(abt|about|approx|approximately|circa|ca|c|est|estimated|calc|calculated|bef|before|aft|after|bet|between|around)\b\.?|~/i;
const YEAR = /(?<![\d])(\d{3,4})(?![\d])/g;

export function parseDate(text: string): ParsedDate {
  const t = text.trim();
  if (!t) return { year: null, approx: false };
  const years = [...t.matchAll(YEAR)].map((m) => Number(m[1])).filter((y) => y >= 100 && y <= 2200);
  const year = years.length ? years[0]! : null;
  const range = years.length > 1;
  return { year, approx: year !== null && (APPROX.test(t) || range) };
}

export const birthYear = (birth: { date: string }): number | null => parseDate(birth.date).year;

/** "1931 to 2004", "c. 1850 to 1920", "born 1990", "died 1920" or "". */
export function lifespan(birth: { date: string }, death: { date: string }): string {
  const b = parseDate(birth.date);
  const d = parseDate(death.date);
  const fmt = (p: ParsedDate) => (p.year === null ? "" : `${p.approx ? "c. " : ""}${p.year}`);
  if (b.year !== null && d.year !== null) return `${fmt(b)} to ${fmt(d)}`;
  if (b.year !== null) return death.date.trim() ? `${fmt(b)} to ?` : `born ${fmt(b)}`;
  if (d.year !== null) return `died ${fmt(d)}`;
  return "";
}

/** What to print next to a name: "living" for living people, otherwise the life span. */
export const lifeLabel = (p: {
  living?: boolean;
  birth: { date: string };
  death: { date: string };
}): string => (p.living ? "living" : lifespan(p.birth, p.death));
