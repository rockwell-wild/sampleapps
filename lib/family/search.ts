import { displayName, type Person } from "./types";

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Case and accent insensitive search across name, birth/death places and notes. Name matches rank first. */
export function searchPeople(people: Record<string, Person>, query: string, limit = 50): Person[] {
  const terms = fold(query).split(/\s+/).filter(Boolean);
  const all = Object.values(people);
  if (!terms.length)
    return all.sort((a, b) => displayName(a).localeCompare(displayName(b))).slice(0, limit);
  const scored: Array<{ p: Person; score: number }> = [];
  for (const p of all) {
    const name = fold(displayName(p));
    const rest = fold(
      `${p.birth.place} ${p.death.place} ${p.birth.date} ${p.death.date} ${p.notes}`,
    );
    let score = 0;
    let ok = true;
    for (const t of terms) {
      if (name.startsWith(t) || name.includes(` ${t}`)) score += 3;
      else if (name.includes(t)) score += 2;
      else if (rest.includes(t)) score += 1;
      else ok = false;
    }
    if (ok) scored.push({ p, score });
  }
  return scored
    .sort((a, b) => b.score - a.score || displayName(a.p).localeCompare(displayName(b.p)))
    .slice(0, limit)
    .map((s) => s.p);
}
