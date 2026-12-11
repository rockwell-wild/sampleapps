import { normalizeAccountName } from "./resolve";

/**
 * Finds the existing account a request names. Exact first (case, punctuation and legal suffixes
 * ignored), then fuzzy: the same words written differently ("Intl" and "International", "Lab" and
 * "Labs", "Bright Moor" and "Brightmoor"), then a small typo ("Halden Frieght"). A fuzzy match must be
 * unambiguous: when two accounts are about as close, nothing is guessed and the caller asks.
 */

export type AccountMatch<A> =
  | { kind: "exact"; account: A }
  | { kind: "fuzzy"; account: A; score: number }
  | { kind: "ambiguous"; candidates: A[] }
  | { kind: "none" };

/** Below this similarity two names are different customers. */
export const FUZZY_THRESHOLD = 0.85;
/** The best candidate must beat the next one by this much, or the match is ambiguous. */
const MARGIN = 0.05;
/** Names shorter than this (after normalizing) only match exactly: a typo there is a different name. */
const MIN_FUZZY_LENGTH = 6;

const ABBREVIATIONS: Record<string, string> = {
  intl: "international",
  mfg: "manufacturing",
  svc: "service",
  svcs: "service",
  tech: "technology",
  techs: "technology",
  technologies: "technology",
  sys: "system",
  grp: "group",
  hldgs: "holding",
  dept: "department",
  univ: "university",
  natl: "national",
  assoc: "association",
  mgmt: "management",
  bros: "brother",
};
const NOISE = new Set(["the", "and", "of"]);

/** Words, not spelling: abbreviations expanded, plurals folded, filler and spaces dropped. */
export function looseAccountKey(name: string): string {
  return normalizeAccountName(name)
    .split(" ")
    .filter((w) => w && !NOISE.has(w))
    .map((w) => ABBREVIATIONS[w] ?? w)
    .map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w))
    .join("");
}

/** Edit distance with adjacent swaps ("Frieght"), bounded by the strings' length. */
function distance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1);
    }
  return d[a.length]![b.length]!;
}

/** 1 for the same words, falling with each edit. */
export function nameSimilarity(a: string, b: string): number {
  const x = looseAccountKey(a);
  const y = looseAccountKey(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (Math.min(x.length, y.length) < MIN_FUZZY_LENGTH) return 0;
  return 1 - distance(x, y) / Math.max(x.length, y.length);
}

export function matchAccount<A extends { name: string }>(
  name: string,
  accounts: readonly A[],
): AccountMatch<A> {
  const key = normalizeAccountName(name);
  const exact = accounts.find((a) => normalizeAccountName(a.name) === key);
  if (exact) return { kind: "exact", account: exact };
  const scored = accounts
    .map((account) => ({ account, score: nameSimilarity(name, account.name) }))
    .filter((c) => c.score >= FUZZY_THRESHOLD)
    .sort((p, q) => q.score - p.score);
  const [best, next] = scored;
  if (!best) return { kind: "none" };
  if (next && best.score - next.score < MARGIN)
    return { kind: "ambiguous", candidates: scored.slice(0, 3).map((c) => c.account) };
  return { kind: "fuzzy", account: best.account, score: Math.round(best.score * 100) / 100 };
}
