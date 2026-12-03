import { parseDate } from "./dates";
import { displayName, type Tier, type TreeData } from "./types";

export type TimelineKind = "birth" | "death" | "marriage";

export interface TimelineEvent {
  key: string;
  kind: TimelineKind;
  year: number;
  approx: boolean;
  /** People this event is about (one, or both partners for a marriage). */
  personIds: string[];
  /** Human text, e.g. "Born: Ada Example". */
  label: string;
  place: string;
  /** Confidence tier of the fact, when one was recorded. */
  conf?: Tier;
}

export interface LifeBar {
  personId: string;
  name: string;
  start: number;
  end: number;
  /** True when the end year is not known (still living or no death date), drawn as an open-ended bar. */
  open: boolean;
}

export interface Timeline {
  events: TimelineEvent[];
  bars: LifeBar[];
  /** People with no usable year anywhere, so the UI can say how many were left out. */
  undated: number;
  minYear: number;
  maxYear: number;
}

const KIND_LABEL: Record<TimelineKind, string> = {
  birth: "Born",
  death: "Died",
  marriage: "Married",
};

/** Events and life spans from the free-text dates. Anything without a parsable year is left out, never guessed. */
export function buildTimeline(
  data: TreeData,
  opts: { personIds?: Set<string>; kinds?: Set<TimelineKind> } = {},
): Timeline {
  const want = (id: string) => !opts.personIds || opts.personIds.has(id);
  const kinds = opts.kinds ?? new Set<TimelineKind>(["birth", "death", "marriage"]);
  const events: TimelineEvent[] = [];
  const bars: LifeBar[] = [];
  let undated = 0;
  const thisYear = new Date().getFullYear();

  for (const p of Object.values(data.people)) {
    if (!want(p.id)) continue;
    const b = parseDate(p.birth.date);
    const d = parseDate(p.death.date);
    if (b.year === null && d.year === null) undated++;
    if (b.year !== null && kinds.has("birth"))
      events.push({
        key: `${p.id}:birth`,
        kind: "birth",
        year: b.year,
        approx: b.approx,
        personIds: [p.id],
        label: `${KIND_LABEL.birth}: ${displayName(p)}`,
        place: p.birth.place,
        conf: p.birth.conf,
      });
    if (d.year !== null && kinds.has("death"))
      events.push({
        key: `${p.id}:death`,
        kind: "death",
        year: d.year,
        approx: d.approx,
        personIds: [p.id],
        label: `${KIND_LABEL.death}: ${displayName(p)}`,
        place: p.death.place,
        conf: p.death.conf,
      });
    const start = b.year ?? d.year;
    if (start !== null) {
      const end = d.year ?? Math.min(thisYear, start + 90);
      bars.push({
        personId: p.id,
        name: displayName(p),
        start: Math.min(start, end),
        end: Math.max(start, end),
        open: d.year === null,
      });
    }
  }
  if (kinds.has("marriage")) {
    for (const f of Object.values(data.families)) {
      const m = parseDate(f.marriage.date);
      if (m.year === null || !f.partners.every(want) || f.partners.length < 1) continue;
      const names = f.partners
        .map((id) => data.people[id])
        .filter(Boolean)
        .map((p) => displayName(p!));
      events.push({
        key: `${f.id}:marriage`,
        kind: "marriage",
        year: m.year,
        approx: m.approx,
        personIds: f.partners,
        label: `${KIND_LABEL.marriage}: ${names.join(" and ")}`,
        place: f.marriage.place,
        conf: f.marriage.conf,
      });
    }
  }
  events.sort((x, y) => x.year - y.year || x.key.localeCompare(y.key));
  bars.sort((x, y) => x.start - y.start || x.name.localeCompare(y.name));
  const years = [...events.map((e) => e.year), ...bars.flatMap((b) => [b.start, b.end])];
  return {
    events,
    bars,
    undated,
    minYear: years.length ? Math.min(...years) : 0,
    maxYear: years.length ? Math.max(...years) : 0,
  };
}
