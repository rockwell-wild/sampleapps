"use client";

import { useId, useMemo, useRef, useState } from "react";
import { Crosshair, Plus, Trash2 } from "lucide-react";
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
} from "@/lib/family/types";
import { ResearchFields } from "@/components/family/research-fields";
import {
  KIND_LABEL,
  PEDIGREE_LABEL,
  SEX_LABEL,
  type Kind,
} from "@/components/family/person-labels";
import { MarriageEditor } from "@/components/family/marriage-editor";
import { AddRelative, RelList, RelRow } from "@/components/family/person-relations";
import { ResearchLog } from "@/components/family/research-log";

const textarea =
  "min-h-24 w-full rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground";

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
