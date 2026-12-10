"use client";

import { useId, useMemo, useState } from "react";
import { Field, Input, Select } from "@/components/ui/field";
import { lifeLabel } from "@/lib/family/dates";
import { buildGraph } from "@/lib/family/graph";
import {
  applyRelation,
  previewRelation,
  relationLabel,
  type BuilderRelation,
} from "@/lib/family/builder";
import { findRelationship } from "@/lib/family/relationship";
import { searchPeople } from "@/lib/family/search";
import { useFamily } from "@/lib/family/store";
import { useViewTree } from "@/lib/family/use-view-tree";
import {
  PARTNER_KINDS,
  PEDIGREES,
  displayName,
  type PartnerKind,
  type Pedigree,
} from "@/lib/family/types";
import { Button } from "@/components/ui/button";
import { auditSources } from "@/lib/family/audit";
import { validateTree } from "@/lib/family/validate";

export function PeopleList() {
  const uid = useId();
  const tree = useViewTree();
  const focusId = useFamily((s) => s.focusId);
  const selectedId = useFamily((s) => s.selectedId);
  const setFocus = useFamily((s) => s.setFocus);
  const [q, setQ] = useState("");
  const results = useMemo(() => searchPeople(tree.people, q, 200), [tree.people, q]);
  return (
    <div className="flex flex-col gap-3">
      <Field
        id={`${uid}-q`}
        label="Search people"
        hint="Name, place, date or note. Matching stays in your browser."
      >
        {(a) => (
          <Input
            {...a}
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            autoComplete="off"
          />
        )}
      </Field>
      <p role="status" className="text-sm text-muted-foreground">
        {results.length} {results.length === 1 ? "person" : "people"}
        {q ? " found" : ""}
      </p>
      <ul className="flex max-h-[28rem] flex-col gap-1 overflow-auto" aria-label="People">
        {results.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              onClick={() => setFocus(p.id)}
              aria-current={p.id === selectedId ? "true" : undefined}
              className="flex w-full items-baseline justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted aria-[current=true]:bg-muted aria-[current=true]:font-semibold"
            >
              <span>
                {displayName(p)}
                {p.id === focusId ? (
                  <span className="ml-2 text-xs text-muted-foreground">(tree centered here)</span>
                ) : null}
              </span>
              <span className="text-xs text-muted-foreground">{lifeLabel(p)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function RelationshipFinder() {
  const uid = useId();
  const tree = useFamily((s) => s.tree);
  const focusId = useFamily((s) => s.focusId);
  const selectedId = useFamily((s) => s.selectedId);
  const people = useMemo(
    () => Object.values(tree.people).sort((a, b) => displayName(a).localeCompare(displayName(b))),
    [tree.people],
  );
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const aId = a && tree.people[a] ? a : (selectedId ?? focusId ?? "");
  const bId = b && tree.people[b] ? b : "";
  const graph = useMemo(() => buildGraph(tree), [tree]);
  const result = aId && bId ? findRelationship(tree, aId, bId, graph) : null;
  const opts = (
    <>
      <option value="">Choose a person</option>
      {people.map((p) => (
        <option key={p.id} value={p.id}>
          {displayName(p)} {lifeLabel(p) ? `(${lifeLabel(p)})` : ""}
        </option>
      ))}
    </>
  );
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        Pick two people to see how they are related, for example &quot;second cousin once
        removed&quot;.
      </p>
      <Field id={`${uid}-a`} label="Person A">
        {(f) => (
          <Select {...f} value={aId} onChange={(e) => setA(e.target.value)}>
            {opts}
          </Select>
        )}
      </Field>
      <Field id={`${uid}-b`} label="Person B">
        {(f) => (
          <Select {...f} value={bId} onChange={(e) => setB(e.target.value)}>
            {opts}
          </Select>
        )}
      </Field>
      <div
        role="status"
        aria-live="polite"
        data-testid="relationship-result"
        className="min-h-12 rounded-md border border-border bg-muted p-3 text-sm"
      >
        {result ? result.sentence : "Choose both people to see the relationship."}
      </div>
    </div>
  );
}

export function ChecksPanel() {
  const tree = useFamily((s) => s.tree);
  const select = useFamily((s) => s.select);
  const warnings = useMemo(() => validateTree(tree), [tree]);
  const audit = useMemo(() => auditSources(tree), [tree]);
  return (
    <div className="flex flex-col gap-3">
      {audit.length ? (
        <section aria-labelledby="audit-h" data-testid="audit-list">
          <h3 id="audit-h" className="text-sm font-semibold">
            Sources and confidence
          </h3>
          <ul className="mt-2 flex flex-col gap-2">
            {audit.map((a, i) => (
              <li
                key={i}
                className="rounded-md border border-border p-2 text-sm"
                data-audit={a.code}
              >
                <span className="font-medium text-[var(--warning)]">Check: </span>
                {a.message}
                <div className="mt-1 flex flex-wrap gap-2">
                  {a.personIds.slice(0, 3).map((id) => (
                    <button
                      key={id}
                      type="button"
                      className="text-link underline underline-offset-2"
                      onClick={() => select(id)}
                    >
                      Open {displayName(tree.people[id]!)}
                    </button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <p className="text-sm text-muted-foreground">
        These checks are advice only. Nothing is blocked, because real family records are often
        incomplete or unusual.
      </p>
      {warnings.length ? (
        <ul className="flex flex-col gap-2" data-testid="warning-list">
          {warnings.map((w, i) => (
            <li key={i} className="rounded-md border border-border p-2 text-sm">
              <span className="font-medium text-[var(--warning)]">Warning: </span>
              {w.message}
              <div className="mt-1 flex flex-wrap gap-2">
                {w.personIds.slice(0, 4).map((id) => (
                  <button
                    key={id}
                    type="button"
                    className="text-link underline underline-offset-2"
                    onClick={() => select(id)}
                  >
                    Open {displayName(tree.people[id]!)}
                  </button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      ) : audit.length ? null : (
        <p className="text-sm" data-testid="no-warnings">
          No problems found.
        </p>
      )}
    </div>
  );
}

const RELATIONS: Array<{ id: BuilderRelation; label: string }> = [
  { id: "parent", label: "parent" },
  { id: "child", label: "child" },
  { id: "partner", label: "partner" },
  { id: "sibling", label: "sibling" },
];

/** Connect two people who are already in the tree, with a plain-language preview before anything changes. */
export function RelationshipBuilder() {
  const uid = useId();
  const tree = useFamily((s) => s.tree);
  const apply = useFamily((s) => s.apply);
  const selectedId = useFamily((s) => s.selectedId);
  const focusId = useFamily((s) => s.focusId);
  const people = useMemo(
    () => Object.values(tree.people).sort((a, b) => displayName(a).localeCompare(displayName(b))),
    [tree.people],
  );
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [relation, setRelation] = useState<BuilderRelation>("parent");
  const [pedigree, setPedigree] = useState<Pedigree>("birth");
  const [partnerKind, setPartnerKind] = useState<PartnerKind>("married");
  const [done, setDone] = useState<string | null>(null);
  const aId = a && tree.people[a] ? a : (selectedId ?? focusId ?? "");
  const bId = b && tree.people[b] ? b : "";
  const input = { a: aId, b: bId, relation, pedigree, partnerKind };
  const preview = aId && bId ? previewRelation(tree, input) : null;
  const opts = (
    <>
      <option value="">Choose a person</option>
      {people.map((p) => (
        <option key={p.id} value={p.id}>
          {displayName(p)} {lifeLabel(p) ? `(${lifeLabel(p)})` : ""}
        </option>
      ))}
    </>
  );
  const showPedigree = relation === "parent" || relation === "child";
  return (
    <div className="flex flex-col gap-4" data-testid="relationship-builder">
      <p className="text-sm text-muted-foreground">
        Link two people who are already in the tree. Read it as a sentence: &quot;A is the parent of
        B&quot;. Use &quot;Add a relative&quot; on a person to create someone new.
      </p>
      <Field id={`${uid}-a`} label="Person A">
        {(f) => (
          <Select
            {...f}
            value={aId}
            onChange={(e) => {
              setA(e.target.value);
              setDone(null);
            }}
          >
            {opts}
          </Select>
        )}
      </Field>
      <Field id={`${uid}-rel`} label="is the">
        {(f) => (
          <Select
            {...f}
            value={relation}
            onChange={(e) => {
              setRelation(e.target.value as BuilderRelation);
              setDone(null);
            }}
          >
            {RELATIONS.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field id={`${uid}-b`} label="of Person B">
        {(f) => (
          <Select
            {...f}
            value={bId}
            onChange={(e) => {
              setB(e.target.value);
              setDone(null);
            }}
          >
            {opts}
          </Select>
        )}
      </Field>
      {showPedigree ? (
        <Field id={`${uid}-ped`} label="Kind of parent-child link">
          {(f) => (
            <Select
              {...f}
              value={pedigree}
              onChange={(e) => setPedigree(e.target.value as Pedigree)}
            >
              {PEDIGREES.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </Select>
          )}
        </Field>
      ) : null}
      {relation === "partner" ? (
        <Field id={`${uid}-pk`} label="Kind of partnership">
          {(f) => (
            <Select
              {...f}
              value={partnerKind}
              onChange={(e) => setPartnerKind(e.target.value as PartnerKind)}
            >
              {PARTNER_KINDS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </Select>
          )}
        </Field>
      ) : null}
      <div
        role="status"
        aria-live="polite"
        data-testid="builder-preview"
        className="min-h-12 rounded-md border border-border bg-muted p-3 text-sm"
      >
        {done ? (
          done
        ) : preview ? (
          <>
            <p>{preview.sentence}</p>
            {preview.problem ? (
              <p className="mt-1 text-[var(--danger)]">{preview.problem}</p>
            ) : null}
          </>
        ) : (
          "Choose both people to preview the link."
        )}
      </div>
      <div>
        <Button
          type="button"
          disabled={!preview || Boolean(preview.problem)}
          onClick={() => {
            if (apply((t) => applyRelation(t, input), { label: relationLabel(tree, input) }))
              setDone(`Done. ${preview!.sentence.replace("will be recorded", "is now recorded")}`);
          }}
        >
          Add relationship
        </Button>
      </div>
    </div>
  );
}
