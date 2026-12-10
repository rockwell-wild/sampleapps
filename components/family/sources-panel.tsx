"use client";

import { useId, useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { TierLegend } from "@/components/family/research-fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import * as ops from "@/lib/family/ops";
import { useFamily } from "@/lib/family/store";
import type { Source } from "@/lib/family/types";

/** The source catalog. Primary sources are original records; secondary ones are compiled or recollected. */
export function SourcesPanel() {
  const tree = useFamily((s) => s.tree);
  const apply = useFamily((s) => s.apply);
  const usage = useMemo(() => ops.sourceUsage(tree), [tree]);
  const list = Object.values(tree.sources).sort((a, b) => a.title.localeCompare(b.title));
  return (
    <div className="flex flex-col gap-4" data-testid="sources-panel">
      <p className="text-sm text-muted-foreground">
        Every fact can cite a source and carry a confidence tier. A fact backed only by a secondary
        source cannot be &quot;confirmed&quot;. Sources stay in this browser.
      </p>
      <TierLegend />
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            apply((t) => ops.addSource(t, { title: "New source" }).tree, {
              label: "Added a source",
            })
          }
        >
          <Plus className="size-4" aria-hidden="true" /> Add a source
        </Button>
      </div>
      {list.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No sources yet. Add one, then pick it on a birth, death, marriage or note.
        </p>
      ) : (
        <ul className="flex flex-col gap-3" aria-label="Sources">
          {list.map((s) => (
            <SourceCard key={s.id} source={s} used={usage[s.id] ?? 0} />
          ))}
        </ul>
      )}
    </div>
  );
}

function SourceCard({ source, used }: { source: Source; used: number }) {
  const uid = useId();
  const apply = useFamily((s) => s.apply);
  const [draft, setDraft] = useState(source);
  const dirty = JSON.stringify(draft) !== JSON.stringify(source);
  return (
    <li className="rounded-lg border border-border p-3">
      <form
        className="flex flex-col gap-3"
        aria-label={`Source ${source.title || "untitled"}`}
        onSubmit={(e) => {
          e.preventDefault();
          const { title, kind, note } = draft;
          apply((t) => ops.updateSource(t, source.id, { title, kind, note }), {
            label: `Updated the source ${title || "Untitled"}`,
          });
        }}
      >
        <Field id={`${uid}-t`} label="Title">
          {(a) => (
            <Input
              {...a}
              value={draft.title}
              maxLength={160}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            />
          )}
        </Field>
        <Field id={`${uid}-k`} label="Kind">
          {(a) => (
            <Select
              {...a}
              value={draft.kind}
              onChange={(e) => setDraft({ ...draft, kind: e.target.value as Source["kind"] })}
            >
              <option value="primary">Primary (an original record)</option>
              <option value="secondary">Secondary (compiled or recollected)</option>
            </Select>
          )}
        </Field>
        <Field id={`${uid}-n`} label="Note">
          {(a) => (
            <Input
              {...a}
              value={draft.note}
              maxLength={300}
              onChange={(e) => setDraft({ ...draft, note: e.target.value })}
            />
          )}
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" size="sm" disabled={!dirty}>
            Save source
          </Button>
          <Badge>{used === 1 ? "Cited by 1 fact" : `Cited by ${used} facts`}</Badge>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`Delete source ${source.title || "untitled"}`}
            onClick={() =>
              apply((t) => ops.deleteSource(t, source.id), {
                label: `Deleted the source ${source.title || "Untitled"}`,
              })
            }
          >
            <Trash2 className="size-4" aria-hidden="true" /> Delete
          </Button>
        </div>
      </form>
    </li>
  );
}
