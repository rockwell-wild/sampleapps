"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Crosshair, Plus, Trash2, Unlink, UserPlus } from "lucide-react";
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
import {
  candidatesFor,
  datesIssue,
  formIssue,
  relationIssue,
  type RelationKind,
} from "@/lib/family/eligibility";
import { ResearchFields } from "@/components/family/research-fields";

const textarea =
  "min-h-24 w-full rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground";
const SEX_LABEL: Record<Sex, string> = { M: "Male", F: "Female", U: "Unknown / not specified" };
type Kind = RelationKind;
const KIND_LABEL: Record<Kind, string> = {
  parent: "Parent",
  partner: "Partner",
  child: "Child",
  sibling: "Sibling",
};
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
  const [addKind, setAddKind] = useState<Kind>("child");
  const [addSignal, setAddSignal] = useState(0);
  const openAdd = (k: Kind) => {
    setAddKind(k);
    setAddSignal((n) => n + 1);
  };
  const fileRef = useRef<HTMLInputElement>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(person);
  const set = <K extends keyof Person>(k: K, v: Person[K]) => {
    setSaved(false);
    setDraft((d) => ({ ...d, [k]: v }));
  };
  const name = (id: string) => displayName(tree.people[id]!);
  const me = displayName(person);

  const parents = graph.parents.get(person.id) ?? [];
  const partners = graph.partners.get(person.id) ?? [];
  const children = graph.children.get(person.id) ?? [];
  const siblings = ops.siblingsOf(tree, person.id);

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
          if (
            apply((t) => ops.updatePerson(t, person.id, patch), {
              label: `Updated ${displayName(draft)}`,
            })
          )
            setSaved(true);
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

      <section aria-labelledby={`${uid}-rel`} className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <h3 id={`${uid}-rel`} className="text-base font-semibold">
            Relationships
          </h3>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Add a relative">
            {(["parent", "partner", "child", "sibling"] as const).map((k) => (
              <Button
                key={k}
                type="button"
                variant="outline"
                size="sm"
                aria-label={`Add a ${KIND_LABEL[k].toLowerCase()} of ${me}`}
                onClick={() => openAdd(k)}
              >
                <Plus className="size-4" aria-hidden="true" /> {KIND_LABEL[k]}
              </Button>
            ))}
          </div>
        </div>
        <RelList title="Parents" empty="No parents recorded.">
          {parents.map((p) => (
            <RelRow
              key={`${p.familyId}-${p.id}`}
              id={p.id}
              tag={p.pedigree === "birth" ? null : PEDIGREE_LABEL[p.pedigree]}
              removeLabel={`Remove ${name(p.id)} as a parent of ${me}`}
              onRemove={() =>
                apply((t) => ops.removeParentLink(t, p.familyId, person.id, p.id), {
                  label: `Removed ${name(p.id)} as a parent of ${me}`,
                })
              }
            />
          ))}
        </RelList>
        <RelList title="Partners" empty="No partners recorded.">
          {partners.map((p) => (
            <RelRow
              key={p.familyId}
              id={p.id}
              tag={p.ended ? "Ended" : p.kind === "married" ? "Married" : null}
              removeLabel={`Remove the partnership of ${me} and ${name(p.id)}`}
              onRemove={() =>
                apply((t) => ops.removePartnership(t, p.familyId, person.id), {
                  label: `Removed the partnership of ${me} and ${name(p.id)}`,
                })
              }
            >
              <label className="flex min-h-6 items-center gap-1.5 text-sm text-muted-foreground">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={p.ended}
                  onChange={(e) =>
                    apply((t) => ops.updateFamily(t, p.familyId, { ended: e.target.checked }), {
                      label: e.target.checked
                        ? `Marked the partnership of ${me} and ${name(p.id)} as ended`
                        : `Marked the partnership of ${me} and ${name(p.id)} as current`,
                    })
                  }
                />
                Partnership ended
              </label>
              <MarriageEditor familyId={p.familyId} />
            </RelRow>
          ))}
        </RelList>
        <RelList title="Children" empty="No children recorded.">
          {children.map((c) => (
            <RelRow
              key={`${c.familyId}-${c.id}`}
              id={c.id}
              removeLabel={`Remove ${name(c.id)} as a child of ${me}`}
              onRemove={() =>
                apply((t) => ops.removeParentLink(t, c.familyId, c.id, person.id), {
                  label: `Removed ${name(c.id)} as a child of ${me}`,
                })
              }
            >
              <label className="sr-only" htmlFor={`${uid}-ped-${c.familyId}-${c.id}`}>
                Relationship of {name(c.id)} to {me}
              </label>
              <Select
                id={`${uid}-ped-${c.familyId}-${c.id}`}
                className="h-8 w-auto text-xs"
                value={c.pedigree}
                onChange={(e) => {
                  const ped = e.target.value as Pedigree;
                  apply((t) => ops.setChildPedigree(t, c.familyId, c.id, ped), {
                    label: `Changed ${name(c.id)} to a ${PEDIGREE_LABEL[ped].toLowerCase()} child`,
                  });
                }}
              >
                {PEDIGREES.map((p) => (
                  <option key={p} value={p}>
                    {PEDIGREE_LABEL[p]}
                  </option>
                ))}
              </Select>
            </RelRow>
          ))}
        </RelList>
        <RelList title="Siblings" empty="No siblings recorded.">
          {siblings.map(({ id, half }) => (
            <RelRow
              key={id}
              id={id}
              tag={half ? "Half" : null}
              removeLabel={`Remove ${name(id)} as a sibling of ${me}`}
              onRemove={
                ops.siblingRemovable(tree, person.id, id)
                  ? () =>
                      apply((t) => ops.removeSibling(t, person.id, id), {
                        label: `Removed ${name(id)} as a sibling of ${me}`,
                      })
                  : null
              }
              note={
                ops.siblingRemovable(tree, person.id, id)
                  ? null
                  : "Shares a recorded parent. Remove a parent link to separate them."
              }
            />
          ))}
        </RelList>
      </section>

      <AddRelative
        personId={person.id}
        kind={addKind}
        onKind={setAddKind}
        focusSignal={addSignal}
      />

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
              apply((t) => ops.deletePerson(t, person.id), { label: `Deleted ${me}` });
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
function RelRow({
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

function AddRelative({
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
