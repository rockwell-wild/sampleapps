"use client";

import { useId } from "react";
import { Field, Select } from "@/components/ui/field";
import { useFamily } from "@/lib/family/store";
import { TIERS, type Tier } from "@/lib/family/types";
import { cn } from "@/lib/utils";

const TIER_STYLE: Record<Tier, string> = {
  confirmed: "text-success",
  probable: "text-link",
  possible: "text-warning",
  unverified: "text-danger",
};

const TIER_HELP: Record<Tier, string> = {
  confirmed: "A primary record states it",
  probable: "Strong but indirect or compiled",
  possible: "Plausible, one weak source",
  unverified: "Family tradition, no record",
};

export function TierBadge({ tier, className }: { tier: Tier; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border border-current bg-card px-2 py-0.5 text-[11px] font-bold tracking-wide",
        TIER_STYLE[tier],
        className,
      )}
      title={TIER_HELP[tier]}
      data-tier={tier}
    >
      {tier}
    </span>
  );
}

export function TierLegend() {
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Confidence tiers">
      {TIERS.map((t) => (
        <li key={t} className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <TierBadge tier={t} /> {TIER_HELP[t]}
        </li>
      ))}
    </ul>
  );
}

/** Confidence tier and source pickers for one fact. Both optional. */
export function ResearchFields({
  label,
  conf,
  src,
  onChange,
}: {
  /** What the fact is, used in labels: "Birth", "Death", "Notes", "Marriage". */
  label: string;
  conf?: Tier;
  src?: string;
  onChange: (v: { conf?: Tier; src?: string }) => void;
}) {
  const uid = useId();
  const sources = useFamily((s) => s.tree.sources);
  const list = Object.values(sources).sort((a, b) => a.title.localeCompare(b.title));
  const known = !src || sources[src];
  return (
    <div className="col-span-2 grid grid-cols-2 gap-3">
      <Field id={`${uid}-conf`} label={`${label} confidence`}>
        {(a) => (
          <Select
            {...a}
            value={conf ?? ""}
            onChange={(e) =>
              onChange({ conf: (e.target.value || undefined) as Tier | undefined, src })
            }
          >
            <option value="">Not rated</option>
            {TIERS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field
        id={`${uid}-src`}
        label={`${label} source`}
        hint={list.length ? undefined : "Add sources in the Sources tab."}
      >
        {(a) => (
          <Select
            {...a}
            value={src ?? ""}
            onChange={(e) => onChange({ conf, src: e.target.value || undefined })}
          >
            <option value="">No source</option>
            {!known ? <option value={src}>Unknown source</option> : null}
            {list.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title || "Untitled source"} ({s.kind})
              </option>
            ))}
          </Select>
        )}
      </Field>
    </div>
  );
}
