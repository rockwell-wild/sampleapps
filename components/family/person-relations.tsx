"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Unlink, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { buildGraph } from "@/lib/family/graph";
import * as ops from "@/lib/family/ops";
import { useFamily } from "@/lib/family/store";
import { LIMITS, displayName, type Pedigree, type Sex } from "@/lib/family/types";
import { lifeLabel } from "@/lib/family/dates";
import { candidatesFor, datesIssue, formIssue, relationIssue } from "@/lib/family/eligibility";
import { SEX_LABEL, type Kind } from "@/components/family/person-labels";

export function RelList({
  title,
  empty,
  children,
}: {
  title: string;
  empty: string;
  children: React.ReactNode;
}) {
  const items = Array.isArray(children) ? children.length : children ? 1 : 0;
  return (
    <div>
      <h4 className="text-sm font-medium">{title}</h4>
      {items ? (
        <ul className="mt-1 flex flex-col divide-y divide-border rounded-md border border-border">
          {children}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{empty}</p>
      )}
    </div>
  );
}

/** One relative: name (opens them), life span, an optional tag, extra controls, and Remove. */
export function RelRow({
  id,
  tag,
  removeLabel,
  onRemove,
  note,
  children,
}: {
  id: string;
  tag?: string | null;
  removeLabel: string;
  onRemove: (() => void) | null;
  note?: string | null;
  children?: React.ReactNode;
}) {
  const p = useFamily((s) => s.tree.people[id]);
  if (!p) return null;
  const life = lifeLabel(p);
  return (
    <li className="flex flex-col gap-1.5 px-3 py-2 text-sm" data-testid="relative">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <button
          type="button"
          className="inline-flex min-h-6 items-center font-medium text-link underline underline-offset-2"
          onClick={() => useFamily.getState().select(id)}
        >
          {displayName(p)}
        </button>
        {life ? <span className="text-muted-foreground">{life}</span> : null}
        {tag ? (
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
            {tag}
          </span>
        ) : null}
        <span className="flex-1" />
        {onRemove ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={removeLabel}
            title={removeLabel}
            onClick={onRemove}
          >
            <Unlink className="size-4" aria-hidden="true" /> Remove
          </Button>
        ) : null}
      </div>
      {children ? <div className="flex flex-wrap items-center gap-3">{children}</div> : null}
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
    </li>
  );
}

const PHRASE: Record<Kind, string> = {
  parent: "a parent",
  child: "a child",
  partner: "a partner",
  sibling: "a sibling",
};

export function AddRelative({
  personId,
  kind,
  onKind,
  focusSignal,
}: {
  personId: string;
  kind: Kind;
  onKind: (k: Kind) => void;
  /** Changes when a quick-add button asks for the form: scroll to it and focus the first field. */
  focusSignal: number;
}) {
  const uid = useId();
  const tree = useFamily((s) => s.tree);
  const apply = useFamily((s) => s.apply);
  const graph = useMemo(() => buildGraph(tree), [tree]);
  const person = tree.people[personId]!;
  const me = displayName(person);
  const [source, setSource] = useState<"new" | "existing">("new");
  const [given, setGiven] = useState("");
  const [surname, setSurname] = useState("");
  const [sex, setSex] = useState<Sex>("U");
  const [born, setBorn] = useState("");
  const [existing, setExisting] = useState("");
  const [otherParent, setOtherParent] = useState("");
  const [pedigree, setPedigree] = useState<Pedigree>("birth");
  const [partnerKind, setPartnerKind] = useState<"married" | "partner">("married");
  const [ended, setEnded] = useState(false);
  const [msg, setMsg] = useState("");
  const sectionRef = useRef<HTMLElement>(null);
  const kindRef = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    if (!focusSignal) return;
    sectionRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    kindRef.current?.focus();
  }, [focusSignal]);

  const ped = kind === "child" || kind === "parent" ? pedigree : "birth";
  const partnerOptions = (graph.partners.get(personId) ?? []).map((p) => p.id);
  const other = kind === "child" && otherParent ? otherParent : undefined;
  const candidates = useMemo(
    () => candidatesFor(tree, personId, kind, { pedigree: ped, otherParentId: other }),
    [tree, personId, kind, ped, other],
  );
  const blocked = formIssue(tree, personId, kind, ped);
  const newDates = { birth: { date: born, place: "" }, death: { date: "", place: "" } };
  const newIssue =
    source === "new" && born.trim()
      ? (datesIssue(person, newDates, kind, ped) ??
        (other ? datesIssue(tree.people[other]!, newDates, "child", ped) : null))
      : null;
  const pickedIssue =
    source === "existing" && existing
      ? relationIssue(tree, personId, existing, kind, { pedigree: ped, otherParentId: other })
      : null;
  const issue = blocked ?? newIssue ?? pickedIssue;
  const subject =
    source === "new"
      ? displayName({ given, surname })
      : existing
        ? displayName(tree.people[existing]!)
        : "";

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (issue) return;
    if (source === "existing" && !existing) return setMsg("Choose a person first.");
    const label = `Added ${subject} as ${PHRASE[kind]} of ${me}`;
    const ok = apply(
      (t) => {
        let target = existing;
        let cur = t;
        if (source === "new") {
          const r = ops.addPerson(t, {
            given: given.trim(),
            surname: surname.trim(),
            sex,
            birth: { date: born.trim(), place: "" },
          });
          cur = r.tree;
          target = r.id;
        }
        switch (kind) {
          case "child":
            return ops.addChild(cur, personId, target, { otherParentId: other, pedigree });
          case "parent":
            return ops.addParent(cur, personId, target, pedigree);
          case "partner":
            return ops.addPartner(cur, personId, target, { kind: partnerKind, ended });
          case "sibling":
            return ops.addSibling(cur, personId, target);
        }
      },
      { label },
    );
    setMsg("");
    if (ok) {
      setGiven("");
      setSurname("");
      setBorn("");
      setExisting("");
    }
  }

  const option = (c: (typeof candidates)[number]) => {
    const p = tree.people[c.id]!;
    const life = lifeLabel(p);
    return (
      <option key={c.id} value={c.id} disabled={Boolean(c.issue)}>
        {displayName(p)}
        {life ? ` (${life})` : ""}
        {c.issue ? `: ${c.issue}` : ""}
      </option>
    );
  };
  const suggested = candidates.filter((c) => c.suggested);
  const open = candidates.filter((c) => !c.issue && !c.suggested);
  const unavailable = candidates.filter((c) => c.issue);

  return (
    <section
      ref={sectionRef}
      aria-labelledby={`${uid}-h`}
      className="flex scroll-mt-24 flex-col gap-3 rounded-lg border border-border p-3"
      data-testid="add-relative"
    >
      <h3 id={`${uid}-h`} className="flex items-center gap-2 text-base font-semibold">
        <UserPlus className="size-4" aria-hidden="true" /> Add a relative of {me}
      </h3>
      <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <Field id={`${uid}-kind`} label="Relationship to this person">
          {(a) => (
            <Select
              {...a}
              ref={kindRef}
              value={kind}
              onChange={(e) => {
                onKind(e.target.value as Kind);
                setExisting("");
                setMsg("");
              }}
            >
              <option value="child">Child</option>
              <option value="parent">Parent</option>
              <option value="partner">Spouse or partner</option>
              <option value="sibling">Sibling</option>
            </Select>
          )}
        </Field>
        <fieldset className="flex gap-4">
          <legend className="sr-only">Who to add</legend>
          <label className="flex min-h-6 items-center gap-1.5 text-sm">
            <input
              type="radio"
              name={`${uid}-src`}
              checked={source === "new"}
              onChange={() => setSource("new")}
            />{" "}
            New person
          </label>
          <label className="flex min-h-6 items-center gap-1.5 text-sm">
            <input
              type="radio"
              name={`${uid}-src`}
              checked={source === "existing"}
              onChange={() => setSource("existing")}
            />{" "}
            Someone already in the tree
          </label>
        </fieldset>
        {source === "new" ? (
          <div className="grid grid-cols-2 gap-3">
            <Field id={`${uid}-g`} label="Given name(s)">
              {(a) => (
                <Input
                  {...a}
                  value={given}
                  maxLength={LIMITS.name}
                  onChange={(e) => setGiven(e.target.value)}
                  autoComplete="off"
                />
              )}
            </Field>
            <Field id={`${uid}-s`} label="Surname">
              {(a) => (
                <Input
                  {...a}
                  value={surname}
                  maxLength={LIMITS.name}
                  onChange={(e) => setSurname(e.target.value)}
                  autoComplete="off"
                />
              )}
            </Field>
            <Field id={`${uid}-sx`} label="Sex">
              {(a) => (
                <Select {...a} value={sex} onChange={(e) => setSex(e.target.value as Sex)}>
                  {(Object.keys(SEX_LABEL) as Sex[]).map((s) => (
                    <option key={s} value={s}>
                      {SEX_LABEL[s]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field id={`${uid}-b`} label="Born (optional)">
              {(a) => (
                <Input
                  {...a}
                  value={born}
                  maxLength={LIMITS.date}
                  placeholder="e.g. 1950 or about 1950"
                  onChange={(e) => setBorn(e.target.value)}
                  aria-invalid={Boolean(newIssue)}
                  aria-describedby={newIssue ? `${uid}-issue` : undefined}
                  autoComplete="off"
                />
              )}
            </Field>
          </div>
        ) : (
          <Field id={`${uid}-ex`} label="Person">
            {(a) => (
              <Select
                {...a}
                value={existing}
                onChange={(e) => {
                  setExisting(e.target.value);
                  setMsg("");
                }}
                aria-invalid={Boolean(pickedIssue)}
                aria-describedby={pickedIssue ? `${uid}-issue` : `${uid}-exhint`}
              >
                <option value="">Choose a person</option>
                {suggested.length ? (
                  <optgroup label="Suggested">{suggested.map(option)}</optgroup>
                ) : null}
                {open.length ? (
                  <optgroup label={suggested.length ? "Everyone else" : "Can be added"}>
                    {open.map(option)}
                  </optgroup>
                ) : null}
                {unavailable.length ? (
                  <optgroup label="Not possible">{unavailable.map(option)}</optgroup>
                ) : null}
              </Select>
            )}
          </Field>
        )}
        {source === "existing" ? (
          <p id={`${uid}-exhint`} className="-mt-2 text-xs text-muted-foreground">
            {open.length + suggested.length} of {candidates.length} can be added as {PHRASE[kind]}.
            The others are listed with the reason.
          </p>
        ) : null}
        {kind === "child" && partnerOptions.length ? (
          <Field id={`${uid}-op`} label="Other parent (optional)">
            {(a) => (
              <Select {...a} value={otherParent} onChange={(e) => setOtherParent(e.target.value)}>
                <option value="">None recorded</option>
                {partnerOptions.map((id) => (
                  <option key={id} value={id}>
                    {displayName(tree.people[id]!)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : null}
        {kind === "child" || kind === "parent" ? (
          <Field id={`${uid}-ped`} label="Parent-child relationship">
            {(a) => (
              <Select
                {...a}
                value={pedigree}
                onChange={(e) => setPedigree(e.target.value as Pedigree)}
              >
                <option value="birth">Birth</option>
                <option value="adopted">Adopted</option>
                <option value="foster">Foster</option>
              </Select>
            )}
          </Field>
        ) : null}
        {kind === "partner" ? (
          <div className="flex flex-wrap items-end gap-4">
            <Field id={`${uid}-pk`} label="Type" className="min-w-40 flex-1">
              {(a) => (
                <Select
                  {...a}
                  value={partnerKind}
                  onChange={(e) => setPartnerKind(e.target.value as "married" | "partner")}
                >
                  <option value="married">Married</option>
                  <option value="partner">Partners</option>
                </Select>
              )}
            </Field>
            <label className="flex min-h-6 items-center gap-1.5 pb-2 text-sm">
              <input type="checkbox" checked={ended} onChange={(e) => setEnded(e.target.checked)} />{" "}
              Ended (divorced or separated)
            </label>
          </div>
        ) : null}
        {issue ? (
          <div id={`${uid}-issue`} className="text-sm text-[var(--danger)]" data-testid="add-issue">
            {blocked ? <p>{blocked}</p> : null}
            {(newIssue ?? pickedIssue) ? (
              <p>{`Not possible: ${subject || "this person"} ${newIssue ?? pickedIssue}.`}</p>
            ) : null}
          </div>
        ) : null}
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={Boolean(issue)}>
            Add {PHRASE[kind].replace(/^an? /, "")}
          </Button>
          <span role="status" className="text-sm text-muted-foreground">
            {msg}
          </span>
        </div>
      </form>
    </section>
  );
}
