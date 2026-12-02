"use client";

import { useId, useMemo, useRef, useState } from "react";
import { Crosshair, Trash2, Unlink, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/field";
import { photoToDataUrl } from "@/lib/family/files";
import { buildGraph } from "@/lib/family/graph";
import * as ops from "@/lib/family/ops";
import { useFamily } from "@/lib/family/store";
import {
  LIMITS,
  PEDIGREES,
  displayName,
  type Pedigree,
  type Person,
  type Sex,
  type Tier,
} from "@/lib/family/types";
import { lifeLabel } from "@/lib/family/dates";
import { ResearchFields } from "@/components/family/research-fields";

const textarea =
  "min-h-24 w-full rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground";
const SEX_LABEL: Record<Sex, string> = { M: "Male", F: "Female", U: "Unknown / not specified" };
const PEDIGREE_LABEL: Record<Pedigree, string> = {
  birth: "Birth",
  adopted: "Adopted",
  foster: "Foster",
  step: "Step",
};

export function PersonPanel({ personId }: { personId: string }) {
  const person = useFamily((s) => s.tree.people[personId]);
  if (!person)
    return (
      <p className="text-sm text-muted-foreground">
        Select a person in the tree or in the People tab.
      </p>
    );
  return <PersonEditor key={personId} person={person} />;
}

function PersonEditor({ person }: { person: Person }) {
  const uid = useId();
  const { tree, apply, setFocus, toggleCollapsed, collapsed, mode } = useFamily();
  const graph = useMemo(() => buildGraph(tree), [tree]);
  const [draft, setDraft] = useState(person);
  const [saved, setSaved] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(person);
  const set = <K extends keyof Person>(k: K, v: Person[K]) => {
    setSaved(false);
    setDraft((d) => ({ ...d, [k]: v }));
  };
  const name = (id: string) => displayName(tree.people[id]!);

  const parents = graph.parents.get(person.id) ?? [];
  const partners = graph.partners.get(person.id) ?? [];
  const children = graph.children.get(person.id) ?? [];
  const sibIds = new Set<string>();
  for (const p of parents)
    for (const c of graph.children.get(p.id) ?? []) if (c.id !== person.id) sibIds.add(c.id);

  async function onPhoto(file: File | undefined) {
    if (!file) return;
    setPhotoError(null);
    const url = await photoToDataUrl(file);
    if (!url)
      return setPhotoError(
        "That image could not be used. Choose a PNG, JPEG or WebP image under 10 MB.",
      );
    set("photo", url);
  }

  return (
    <div className="flex flex-col gap-6">
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          const patch: Partial<Person> = { ...draft };
          delete patch.id;
          if (apply((t) => ops.updatePerson(t, person.id, patch))) setSaved(true);
        }}
        aria-label={`Details for ${displayName(person)}`}
      >
        <div className="grid grid-cols-2 gap-3">
          <Field id={`${uid}-given`} label="Given name(s)">
            {(a) => (
              <Input
                {...a}
                value={draft.given}
                maxLength={LIMITS.name}
                onChange={(e) => set("given", e.target.value)}
                autoComplete="off"
              />
            )}
          </Field>
          <Field id={`${uid}-surname`} label="Surname">
            {(a) => (
              <Input
                {...a}
                value={draft.surname}
                maxLength={LIMITS.name}
                onChange={(e) => set("surname", e.target.value)}
                autoComplete="off"
              />
            )}
          </Field>
        </div>
        <Field id={`${uid}-sex`} label="Sex" hint="Used for relationship wording only.">
          {(a) => (
            <Select {...a} value={draft.sex} onChange={(e) => set("sex", e.target.value as Sex)}>
              {(Object.keys(SEX_LABEL) as Sex[]).map((s) => (
                <option key={s} value={s}>
                  {SEX_LABEL[s]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className="flex flex-col gap-1">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              className="size-4 accent-[var(--primary)]"
              checked={Boolean(draft.living)}
              aria-describedby={`${uid}-living-hint`}
              onChange={(e) => set("living", e.target.checked ? true : undefined)}
            />
            This person is living
          </label>
          <p id={`${uid}-living-hint`} className="text-xs text-muted-foreground">
            Their details are hidden on screen and left out of every export. They stay in this
            browser until you untick this.
          </p>
        </div>
        {draft.living ? (
          <p
            role="note"
            className="rounded-md border border-border bg-muted p-3 text-sm"
            data-testid="living-withheld"
          >
            Details withheld while this person is marked living.
          </p>
        ) : null}
        <fieldset className="grid grid-cols-2 gap-3" hidden={Boolean(draft.living)}>
          <legend className="mb-1.5 text-sm font-medium">Birth</legend>
          <Field id={`${uid}-bd`} label="Date" hint='Free text, e.g. "about 1950"'>
            {(a) => (
              <Input
                {...a}
                value={draft.birth.date}
                maxLength={LIMITS.date}
                onChange={(e) => set("birth", { ...draft.birth, date: e.target.value })}
                autoComplete="off"
              />
            )}
          </Field>
          <Field id={`${uid}-bp`} label="Place">
            {(a) => (
              <Input
                {...a}
                value={draft.birth.place}
                maxLength={LIMITS.place}
                onChange={(e) => set("birth", { ...draft.birth, place: e.target.value })}
                autoComplete="off"
              />
            )}
          </Field>
          <ResearchFields
            label="Birth"
            conf={draft.birth.conf}
            src={draft.birth.src}
            onChange={(v) => set("birth", { ...draft.birth, conf: v.conf, src: v.src })}
          />
        </fieldset>
        <fieldset className="grid grid-cols-2 gap-3" hidden={Boolean(draft.living)}>
          <legend className="mb-1.5 text-sm font-medium">Death</legend>
          <Field id={`${uid}-dd`} label="Date">
            {(a) => (
              <Input
                {...a}
                value={draft.death.date}
                maxLength={LIMITS.date}
                onChange={(e) => set("death", { ...draft.death, date: e.target.value })}
                autoComplete="off"
              />
            )}
          </Field>
          <Field id={`${uid}-dp`} label="Place">
            {(a) => (
              <Input
                {...a}
                value={draft.death.place}
                maxLength={LIMITS.place}
                onChange={(e) => set("death", { ...draft.death, place: e.target.value })}
                autoComplete="off"
              />
            )}
          </Field>
          <ResearchFields
            label="Death"
            conf={draft.death.conf}
            src={draft.death.src}
            onChange={(v) => set("death", { ...draft.death, conf: v.conf, src: v.src })}
          />
        </fieldset>
        <div className="grid gap-3" hidden={Boolean(draft.living)}>
          <Field id={`${uid}-notes`} label="Notes" hint={`${draft.notes.length}/${LIMITS.notes}`}>
            {(a) => (
              <textarea
                {...a}
                className={textarea}
                value={draft.notes}
                maxLength={LIMITS.notes}
                onChange={(e) => set("notes", e.target.value)}
              />
            )}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <ResearchFields
              label="Notes"
              conf={draft.noteConf}
              src={draft.noteSrc}
              onChange={(v) => {
                setSaved(false);
                setDraft((d) => ({ ...d, noteConf: v.conf, noteSrc: v.src }));
              }}
            />
          </div>
          <ResearchLog
            log={draft.log ?? []}
            onChange={(l) => set("log", l.length ? l : undefined)}
          />
        </div>
        <div className="flex flex-col gap-2" hidden={Boolean(draft.living)}>
          <span className="text-sm font-medium">Photo (optional)</span>
          <div className="flex items-center gap-3">
            {draft.photo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={draft.photo}
                alt={`Photo of ${displayName(draft)}`}
                className="size-14 rounded-md border border-border object-cover"
              />
            ) : (
              <span className="text-sm text-muted-foreground">No photo</span>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              id={`${uid}-photo`}
              aria-label="Choose a photo"
              onChange={(e) =>
                void onPhoto(e.target.files?.[0]).finally(() => (e.target.value = ""))
              }
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => fileRef.current?.click()}
            >
              {draft.photo ? "Replace" : "Add photo"}
            </Button>
            {draft.photo ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => set("photo", undefined)}
              >
                Remove
              </Button>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">
            Resized and kept only in this browser. Please avoid photos of children or anyone who has
            not agreed.
          </p>
          {photoError ? (
            <p role="alert" className="text-sm text-[var(--danger)]">
              {photoError}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={!dirty}>
            Save changes
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!dirty}
            onClick={() => (setDraft(person), setSaved(false))}
          >
            Discard
          </Button>
          <span role="status" className="text-sm text-muted-foreground">
            {saved && !dirty ? "Saved." : dirty ? "Unsaved changes." : ""}
          </span>
        </div>
      </form>

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => setFocus(person.id)}>
          <Crosshair className="size-4" aria-hidden="true" /> Center tree on this person
        </Button>
        {children.length && mode !== "ancestors" ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-pressed={collapsed.includes(person.id)}
            onClick={() => toggleCollapsed(person.id)}
          >
            {collapsed.includes(person.id) ? "Expand descendants" : "Collapse descendants"}
          </Button>
        ) : null}
        <Button type="button" variant="outline" size="sm" onClick={() => setConfirmDelete(true)}>
          <Trash2 className="size-4" aria-hidden="true" /> Delete person
        </Button>
      </div>

      <section aria-labelledby={`${uid}-rel`} className="flex flex-col gap-3">
        <h3 id={`${uid}-rel`} className="text-base font-semibold">
          Relationships
        </h3>
        <RelList title="Parents" empty="No parents recorded.">
          {parents.map((p) => (
            <RelRow
              key={`${p.familyId}-${p.id}`}
              label={`${name(p.id)} (${PEDIGREE_LABEL[p.pedigree].toLowerCase()})`}
              onSelect={() => useFamily.getState().select(p.id)}
              unlinkLabel={`Remove ${name(p.id)} as a parent`}
              onUnlink={() => apply((t) => ops.removePartnerLink(t, p.familyId, p.id))}
            />
          ))}
        </RelList>
        <RelList title="Partners" empty="No partners recorded.">
          {partners.map((p) => (
            <li key={p.familyId} className="flex flex-wrap items-center gap-2 text-sm">
              <button
                type="button"
                className="text-link underline underline-offset-2"
                onClick={() => useFamily.getState().select(p.id)}
              >
                {name(p.id)}
              </button>
              <label className="flex items-center gap-1.5 text-muted-foreground">
                <input
                  type="checkbox"
                  checked={p.ended}
                  onChange={(e) =>
                    apply((t) => ops.updateFamily(t, p.familyId, { ended: e.target.checked }))
                  }
                />
                Partnership ended
              </label>
              <MarriageEditor familyId={p.familyId} />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`Remove partnership with ${name(p.id)}`}
                onClick={() => apply((t) => ops.removePartnerLink(t, p.familyId, person.id))}
              >
                <Unlink className="size-4" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </RelList>
        <RelList title="Children" empty="No children recorded.">
          {children.map((c) => (
            <li key={`${c.familyId}-${c.id}`} className="flex flex-wrap items-center gap-2 text-sm">
              <button
                type="button"
                className="text-link underline underline-offset-2"
                onClick={() => useFamily.getState().select(c.id)}
              >
                {name(c.id)}
              </button>
              <label className="sr-only" htmlFor={`${uid}-ped-${c.familyId}-${c.id}`}>
                Relationship of {name(c.id)} to {displayName(person)}
              </label>
              <Select
                id={`${uid}-ped-${c.familyId}-${c.id}`}
                className="h-8 w-auto text-xs"
                value={c.pedigree}
                onChange={(e) =>
                  apply((t) =>
                    ops.setChildPedigree(t, c.familyId, c.id, e.target.value as Pedigree),
                  )
                }
              >
                {PEDIGREES.map((p) => (
                  <option key={p} value={p}>
                    {PEDIGREE_LABEL[p]}
                  </option>
                ))}
              </Select>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`Remove ${name(c.id)} as a child`}
                onClick={() => apply((t) => ops.removeChildLink(t, c.familyId, c.id))}
              >
                <Unlink className="size-4" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </RelList>
        <RelList title="Siblings" empty="No siblings recorded.">
          {[...sibIds].map((id) => (
            <li key={id} className="text-sm">
              <button
                type="button"
                className="text-link underline underline-offset-2"
                onClick={() => useFamily.getState().select(id)}
              >
                {name(id)}
              </button>{" "}
              <span className="text-muted-foreground">{lifeLabel(tree.people[id]!)}</span>
            </li>
          ))}
        </RelList>
      </section>

      <AddRelative personId={person.id} />

      <Dialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={`Delete ${displayName(person)}?`}
      >
        <p className="text-sm text-muted-foreground">
          This removes the person and their links to relatives. You can undo it right after.
        </p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => setConfirmDelete(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            onClick={() => {
              setConfirmDelete(false);
              apply((t) => ops.deletePerson(t, person.id));
            }}
          >
            Delete person
          </Button>
        </div>
      </Dialog>
    </div>
  );
}

/** Marriage date, place, confidence and source for one family. Saved explicitly, so typing is not undo noise. */
function MarriageEditor({ familyId }: { familyId: string }) {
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
              onClick={() => apply((t) => ops.updateFamily(t, familyId, { marriage: draft }))}
            >
              Save marriage details
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ResearchLog({
  log,
  onChange,
}: {
  log: Array<{ date: string; text: string }>;
  onChange: (l: Array<{ date: string; text: string }>) => void;
}) {
  const uid = useId();
  const [date, setDate] = useState("");
  const [text, setText] = useState("");
  const full = log.length >= LIMITS.logEntries;
  return (
    <section
      aria-labelledby={`${uid}-h`}
      className="flex flex-col gap-2"
      data-testid="research-log"
    >
      <h3 id={`${uid}-h`} className="text-sm font-medium">
        Research log
      </h3>
      <p className="text-xs text-muted-foreground">
        What you found, where, and what you changed. Saved with the person.
      </p>
      {log.length ? (
        <ol className="grid gap-1.5 text-sm" aria-label="Research log entries">
          {log.map((l, i) => (
            <li
              key={i}
              className="flex items-start justify-between gap-2 rounded-md border border-border p-2"
            >
              <span>
                {l.date ? <span className="mr-2 font-medium tabular-nums">{l.date}</span> : null}
                <span className="whitespace-pre-wrap">{l.text}</span>
              </span>
              <button
                type="button"
                className="shrink-0 text-xs text-link underline underline-offset-2"
                aria-label={`Remove log entry ${i + 1}`}
                onClick={() => onChange(log.filter((_, j) => j !== i))}
              >
                Remove
              </button>
            </li>
          ))}
        </ol>
      ) : null}
      <div className="grid grid-cols-[8rem_1fr] gap-2">
        <Field id={`${uid}-d`} label="Entry date">
          {(a) => (
            <Input
              {...a}
              value={date}
              maxLength={20}
              placeholder="2026-01-12"
              onChange={(e) => setDate(e.target.value)}
              autoComplete="off"
            />
          )}
        </Field>
        <Field id={`${uid}-t`} label="Entry">
          {(a) => (
            <Input
              {...a}
              value={text}
              maxLength={LIMITS.logText}
              onChange={(e) => setText(e.target.value)}
              autoComplete="off"
            />
          )}
        </Field>
      </div>
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!text.trim() || full}
          onClick={() => {
            onChange([...log, { date: date.trim(), text: text.trim() }]);
            setDate("");
            setText("");
          }}
        >
          Add to log
        </Button>
        {full ? <span className="ml-2 text-xs text-muted-foreground">The log is full.</span> : null}
      </div>
    </section>
  );
}

function RelList({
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
        <ul className="mt-1 flex flex-col gap-1">{children}</ul>
      ) : (
        <p className="text-sm text-muted-foreground">{empty}</p>
      )}
    </div>
  );
}

function RelRow({
  label,
  onSelect,
  unlinkLabel,
  onUnlink,
}: {
  label: string;
  onSelect: () => void;
  unlinkLabel: string;
  onUnlink: () => void;
}) {
  return (
    <li className="flex items-center gap-2 text-sm">
      <button type="button" className="text-link underline underline-offset-2" onClick={onSelect}>
        {label}
      </button>
      <Button type="button" variant="ghost" size="sm" aria-label={unlinkLabel} onClick={onUnlink}>
        <Unlink className="size-4" aria-hidden="true" />
      </Button>
    </li>
  );
}

type Kind = "child" | "parent" | "partner" | "sibling";

function AddRelative({ personId }: { personId: string }) {
  const uid = useId();
  const tree = useFamily((s) => s.tree);
  const apply = useFamily((s) => s.apply);
  const graph = useMemo(() => buildGraph(tree), [tree]);
  const [kind, setKind] = useState<Kind>("child");
  const [source, setSource] = useState<"new" | "existing">("new");
  const [given, setGiven] = useState("");
  const [surname, setSurname] = useState("");
  const [sex, setSex] = useState<Sex>("U");
  const [existing, setExisting] = useState("");
  const [otherParent, setOtherParent] = useState("");
  const [pedigree, setPedigree] = useState<Pedigree>("birth");
  const [partnerKind, setPartnerKind] = useState<"married" | "partner">("married");
  const [ended, setEnded] = useState(false);
  const [msg, setMsg] = useState("");

  const others = Object.values(tree.people)
    .filter((p) => p.id !== personId)
    .sort((a, b) => displayName(a).localeCompare(displayName(b)));
  const partnerOptions = (graph.partners.get(personId) ?? []).map((p) => p.id);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (source === "existing" && !existing) return setMsg("Choose a person first.");
    const label =
      source === "new" ? displayName({ given, surname }) : displayName(tree.people[existing]!);
    const ok = apply((t) => {
      let target = existing;
      let cur = t;
      if (source === "new") {
        const r = ops.addPerson(t, { given: given.trim(), surname: surname.trim(), sex });
        cur = r.tree;
        target = r.id;
      }
      switch (kind) {
        case "child":
          return ops.addChild(cur, personId, target, {
            otherParentId: otherParent || undefined,
            pedigree,
          });
        case "parent":
          return ops.addParent(cur, personId, target, pedigree);
        case "partner":
          return ops.addPartner(cur, personId, target, { kind: partnerKind, ended });
        case "sibling":
          return ops.addSibling(cur, personId, target);
      }
    });
    if (ok) {
      setMsg(
        `Added ${label} as ${kind === "partner" ? "a partner" : kind === "sibling" ? "a sibling" : `a ${kind}`}.`,
      );
      setGiven("");
      setSurname("");
      setExisting("");
    } else setMsg("");
  }

  return (
    <section
      aria-labelledby={`${uid}-h`}
      className="flex flex-col gap-3 rounded-lg border border-border p-3"
    >
      <h3 id={`${uid}-h`} className="flex items-center gap-2 text-base font-semibold">
        <UserPlus className="size-4" aria-hidden="true" /> Add a relative
      </h3>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <Field id={`${uid}-kind`} label="Relationship to this person">
          {(a) => (
            <Select {...a} value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
              <option value="child">Child</option>
              <option value="parent">Parent</option>
              <option value="partner">Spouse or partner</option>
              <option value="sibling">Sibling</option>
            </Select>
          )}
        </Field>
        <fieldset className="flex gap-4">
          <legend className="sr-only">Who to add</legend>
          <label className="flex items-center gap-1.5 text-sm">
            <input
              type="radio"
              name={`${uid}-src`}
              checked={source === "new"}
              onChange={() => setSource("new")}
            />{" "}
            New person
          </label>
          <label className="flex items-center gap-1.5 text-sm">
            <input
              type="radio"
              name={`${uid}-src`}
              checked={source === "existing"}
              onChange={() => setSource("existing")}
            />{" "}
            Existing person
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
            <Field id={`${uid}-sx`} label="Sex" className="col-span-2">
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
          </div>
        ) : (
          <Field id={`${uid}-ex`} label="Person">
            {(a) => (
              <Select {...a} value={existing} onChange={(e) => setExisting(e.target.value)}>
                <option value="">Choose a person</option>
                {others.map((p) => (
                  <option key={p.id} value={p.id}>
                    {displayName(p)} {lifeLabel(p) ? `(${lifeLabel(p)})` : ""}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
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
            <label className="flex items-center gap-1.5 pb-2 text-sm">
              <input type="checkbox" checked={ended} onChange={(e) => setEnded(e.target.checked)} />{" "}
              Ended (divorced or separated)
            </label>
          </div>
        ) : null}
        <div className="flex items-center gap-3">
          <Button type="submit">Add</Button>
          <span role="status" className="text-sm text-muted-foreground">
            {msg}
          </span>
        </div>
      </form>
    </section>
  );
}
