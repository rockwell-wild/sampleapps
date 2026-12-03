"use client";

import { useId, useMemo, useState } from "react";
import { TierBadge } from "@/components/family/research-fields";
import { Field, Select } from "@/components/ui/field";
import { ancestorsOf, buildGraph, descendantsOf } from "@/lib/family/graph";
import { buildTimeline, type TimelineKind } from "@/lib/family/timeline";
import { useFamily } from "@/lib/family/store";
import { useViewTree } from "@/lib/family/use-view-tree";
import { cn } from "@/lib/utils";

const MAX_ROWS = 60;
const W = 900;
const ROW = 22;
const LEFT = 150;
const TOP = 26;

function tickStep(span: number): number {
  for (const s of [5, 10, 25, 50, 100, 250]) if (span / s <= 10) return s;
  return 500;
}

const KINDS: Array<{ id: TimelineKind; label: string }> = [
  { id: "birth", label: "Births" },
  { id: "death", label: "Deaths" },
  { id: "marriage", label: "Marriages" },
];

/** Interactive timeline: life-span bars plus a dated event list. Selecting anything centers the tree on that person. */
export function TimelineView() {
  const uid = useId();
  const tree = useViewTree();
  const focusId = useFamily((s) => s.focusId);
  const selectedId = useFamily((s) => s.selectedId);
  const setFocus = useFamily((s) => s.setFocus);
  const [scope, setScope] = useState<"all" | "line">("all");
  const [kinds, setKinds] = useState<Set<TimelineKind>>(new Set(["birth", "death", "marriage"]));

  const personIds = useMemo(() => {
    if (scope === "all" || !focusId || !tree.people[focusId]) return undefined;
    const g = buildGraph(tree);
    return new Set([
      focusId,
      ...ancestorsOf(g, focusId).keys(),
      ...descendantsOf(g, focusId).keys(),
    ]);
  }, [scope, focusId, tree]);
  const tl = useMemo(() => buildTimeline(tree, { personIds, kinds }), [tree, personIds, kinds]);
  const bars = tl.bars.slice(0, MAX_ROWS);

  const min = Math.floor((tl.minYear - 2) / 10) * 10;
  const max = Math.ceil((tl.maxYear + 2) / 10) * 10;
  const span = Math.max(1, max - min);
  const x = (y: number) => LEFT + ((y - min) / span) * (W - LEFT - 12);
  const step = tickStep(span);
  const ticks: number[] = [];
  for (let y = Math.ceil(min / step) * step; y <= max; y += step) ticks.push(y);
  const height = TOP + bars.length * ROW + 8;

  const decades = new Map<number, typeof tl.events>();
  for (const e of tl.events) {
    const d = Math.floor(e.year / 10) * 10;
    decades.set(d, [...(decades.get(d) ?? []), e]);
  }

  const toggle = (k: TimelineKind) =>
    setKinds((cur) => {
      const n = new Set(cur);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  return (
    <section
      aria-labelledby={`${uid}-h`}
      className="flex flex-col gap-4 rounded-lg border border-border p-4"
      data-testid="timeline"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id={`${uid}-h`} className="text-lg font-semibold">
            Timeline
          </h2>
          <p className="text-sm text-muted-foreground">
            Select a bar or an event to center the tree on that person. Dates are read from the
            years you typed; people without a year are left out.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-4">
          <Field id={`${uid}-scope`} label="Who">
            {(a) => (
              <Select
                {...a}
                value={scope}
                onChange={(e) => setScope(e.target.value as "all" | "line")}
              >
                <option value="all">Everyone</option>
                <option value="line">Centered person&apos;s direct line</option>
              </Select>
            )}
          </Field>
          <fieldset className="flex gap-3 pb-2 text-sm">
            <legend className="sr-only">Event types</legend>
            {KINDS.map((k) => (
              <label key={k.id} className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  className="size-4 accent-[var(--primary)]"
                  checked={kinds.has(k.id)}
                  onChange={() => toggle(k.id)}
                />
                {k.label}
              </label>
            ))}
          </fieldset>
        </div>
      </div>

      {tl.bars.length === 0 && tl.events.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="timeline-empty">
          Nothing to show yet. Add birth or death years to people and they appear here.
        </p>
      ) : (
        <>
          <div className="relative overflow-x-auto">
            <svg
              viewBox={`0 0 ${W} ${height}`}
              role="group"
              aria-label="Life spans by year"
              className="min-w-[640px] w-full"
              data-testid="timeline-chart"
            >
              {ticks.map((y) => (
                <g key={y}>
                  <line x1={x(y)} x2={x(y)} y1={TOP - 6} y2={height - 4} stroke="var(--border)" />
                  <text
                    x={x(y)}
                    y={12}
                    textAnchor="middle"
                    fontSize="11"
                    fill="var(--muted-foreground)"
                  >
                    {y}
                  </text>
                </g>
              ))}
              {bars.map((b, i) => {
                const y = TOP + i * ROW;
                const active = b.personId === selectedId;
                const label = `${b.name}, ${b.start} to ${b.open ? "unknown" : b.end}`;
                return (
                  <g
                    key={b.personId}
                    role="button"
                    tabIndex={0}
                    aria-label={label}
                    aria-pressed={active}
                    data-person={b.personId}
                    className="cursor-pointer outline-none [&:focus-visible>rect.focus]:stroke-[var(--ring)] [&:focus-visible>rect.focus]:opacity-100"
                    onClick={() => setFocus(b.personId)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setFocus(b.personId);
                      }
                    }}
                  >
                    <rect
                      className="focus"
                      x={2}
                      y={y - 2}
                      width={W - 4}
                      height={ROW - 2}
                      rx={4}
                      fill="none"
                      stroke="transparent"
                      strokeWidth={2}
                      opacity={0}
                    />
                    <title>{label}</title>
                    <text
                      x={LEFT - 8}
                      y={y + 12}
                      textAnchor="end"
                      fontSize="12"
                      fill="currentColor"
                      fontWeight={active ? 700 : 400}
                    >
                      {b.name.length > 22 ? `${b.name.slice(0, 21)}…` : b.name}
                    </text>
                    <rect
                      x={x(b.start)}
                      y={y + 2}
                      width={Math.max(3, x(b.end) - x(b.start))}
                      height={ROW - 8}
                      rx={3}
                      fill="var(--primary)"
                      opacity={b.open ? 0.45 : active ? 1 : 0.8}
                      strokeDasharray={b.open ? "4 3" : undefined}
                      stroke={active ? "var(--foreground)" : b.open ? "var(--primary)" : "none"}
                      strokeWidth={active ? 2 : 1}
                    />
                  </g>
                );
              })}
            </svg>
          </div>
          {tl.bars.length > MAX_ROWS ? (
            <p className="text-sm text-muted-foreground">
              Showing the first {MAX_ROWS} of {tl.bars.length} life spans. Use &quot;Centered
              person&apos;s direct line&quot; to narrow it.
            </p>
          ) : null}
          <p className="text-xs text-muted-foreground">
            Faded dashed bars have no death year, so their end is not known.
            {tl.undated
              ? ` ${tl.undated} ${tl.undated === 1 ? "person has" : "people have"} no usable year and ${tl.undated === 1 ? "is" : "are"} not shown.`
              : ""}
          </p>

          <div>
            <h3 className="text-base font-semibold">Events</h3>
            <ol
              className="mt-2 grid gap-3"
              aria-label="Events by decade"
              data-testid="timeline-events"
            >
              {[...decades.entries()].map(([decade, list]) => (
                <li key={decade}>
                  <p className="text-sm font-semibold text-muted-foreground">{decade}s</p>
                  <ul className="mt-1 grid gap-1">
                    {list.map((e) => (
                      <li key={e.key}>
                        <button
                          type="button"
                          onClick={() => setFocus(e.personIds[0]!)}
                          className={cn(
                            "flex w-full flex-wrap items-baseline gap-x-3 rounded-md px-2 py-1 text-left text-sm hover:bg-muted",
                            e.personIds.includes(selectedId ?? "") && "bg-muted font-medium",
                          )}
                        >
                          <span className="w-16 shrink-0 tabular-nums text-muted-foreground">
                            {e.approx ? "c. " : ""}
                            {e.year}
                          </span>
                          <span>{e.label}</span>
                          {e.place ? (
                            <span className="text-muted-foreground">{e.place}</span>
                          ) : null}
                          {e.conf ? <TierBadge tier={e.conf} /> : null}
                        </button>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ol>
          </div>
        </>
      )}
    </section>
  );
}
