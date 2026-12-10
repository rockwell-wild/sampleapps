"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import * as ops from "@/lib/family/ops";
import { useFamily } from "@/lib/family/store";
import { LIMITS, type Tier } from "@/lib/family/types";
import { ResearchFields } from "@/components/family/research-fields";

/** Marriage date, place, confidence and source for one family. Saved explicitly, so typing is not undo noise. */
export function MarriageEditor({ familyId }: { familyId: string }) {
  const uid = useId();
  const marriage = useFamily((s) => s.tree.families[familyId]?.marriage);
  const apply = useFamily((s) => s.apply);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(marriage);
  if (!marriage || !draft) return null;
  const dirty = JSON.stringify(draft) !== JSON.stringify(marriage);
  return (
    <div className="basis-full">
      <button
        type="button"
        className="text-xs text-link underline underline-offset-2"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {open ? "Hide marriage details" : "Marriage details"}
        {marriage.date ? ` (${marriage.date})` : ""}
      </button>
      {open ? (
        <div className="mt-2 grid grid-cols-2 gap-3 rounded-md border border-border p-3">
          <Field id={`${uid}-md`} label="Marriage date">
            {(a) => (
              <Input
                {...a}
                value={draft.date}
                maxLength={LIMITS.date}
                autoComplete="off"
                onChange={(e) => setDraft({ ...draft, date: e.target.value })}
              />
            )}
          </Field>
          <Field id={`${uid}-mp`} label="Marriage place">
            {(a) => (
              <Input
                {...a}
                value={draft.place}
                maxLength={LIMITS.place}
                autoComplete="off"
                onChange={(e) => setDraft({ ...draft, place: e.target.value })}
              />
            )}
          </Field>
          <ResearchFields
            label="Marriage"
            conf={draft.conf as Tier | undefined}
            src={draft.src}
            onChange={(v) => setDraft({ ...draft, conf: v.conf, src: v.src })}
          />
          <div className="col-span-2">
            <Button
              type="button"
              size="sm"
              disabled={!dirty}
              onClick={() =>
                apply((t) => ops.updateFamily(t, familyId, { marriage: draft }), {
                  label: "Updated marriage details",
                })
              }
            >
              Save marriage details
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
