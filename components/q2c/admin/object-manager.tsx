"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Boxes, Plus, Wand2 } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { notifyNavChanged } from "@/components/q2c/admin/admin-nav-bus";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/field";
import { apiFetch, ApiClientError } from "@/lib/api/client";
import { STANDARD_NAV } from "@/lib/nav/items";
import { MAX_OBJECTS, apiNameFrom, type FieldDef, type ObjectDef } from "@/lib/objects/types";

type Row = ObjectDef & { recordCount: number };

const STANDARD_OBJECTS = [
  ["Account", "accounts", "A customer. Holds the billing contact, country and currency."],
  ["Order", "orders", "A proposal that becomes an order. Lines, pricing and approvals."],
  ["Contract", "contracts", "The agreement with redlines, review and signature."],
  ["Asset", "assets", "What was sold. Created when a contract is signed."],
  ["Amendment", "amendments", "A mid-term change to a signed contract."],
  ["Obligation", "obligations", "Something owed under a contract, with an owner and a due date."],
  ["Task", "tasks", "Manual and derived to-dos."],
] as const;

const EXAMPLE: {
  api: string;
  label: string;
  plural: string;
  description: string;
  fields: FieldDef[];
} = {
  api: "installation",
  label: "Installation",
  plural: "Installations",
  description: "A desk delivery and set-up at a customer site.",
  fields: [
    { id: "account", label: "Account", type: "lookup", required: false },
    {
      id: "status",
      label: "Status",
      type: "picklist",
      required: true,
      options: ["Planned", "Scheduled", "In progress", "Done"],
    },
    { id: "scheduled_for", label: "Scheduled for", type: "date", required: false },
    { id: "crew_size", label: "Crew size", type: "number", required: false },
    { id: "site_contact", label: "Site contact", type: "email", required: false },
    { id: "notes", label: "Notes", type: "longtext", required: false },
  ],
};

/** The admin's Object Manager: what the app is made of, and the objects you add to it. */
export function ObjectManager() {
  const router = useRouter();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [plural, setPlural] = useState("");
  const [pluralTouched, setPluralTouched] = useState(false);
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      apiFetch<{ data: Row[] }>("/api/v1/objects")
        .then((r) => setRows(r.data))
        .catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not load objects")),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const api = apiNameFrom(label);
  const full = (rows?.length ?? 0) >= MAX_OBJECTS;

  async function create(body: Omit<typeof EXAMPLE, "fields"> & { fields?: FieldDef[] }) {
    setBusy(true);
    setFormError(null);
    try {
      const o = await apiFetch<ObjectDef>("/api/v1/objects", {
        method: "POST",
        body: { fields: [], ...body },
      });
      notifyNavChanged();
      router.push(`/quote-to-cash/admin/objects/${o.id}`);
    } catch (e) {
      setFormError(
        e instanceof ApiClientError || e instanceof Error
          ? e.message
          : "Could not create the object",
      );
      setBusy(false);
    }
  }

  return (
    <>
      <Breadcrumbs
        items={[
          { label: "Quote-to-Cash" },
          { label: "Admin", href: "/quote-to-cash/admin" },
          { label: "Object Manager" },
        ]}
      />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Object Manager</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Everything in the app is an object with fields. The standard ones are fixed. Add your
            own for anything the standard objects do not cover: it gets its own list, record pages,
            API and sidebar tab.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={full || busy || rows?.some((r) => r.api === EXAMPLE.api)}
            onClick={() => void create(EXAMPLE)}
            data-testid="create-example"
          >
            <Wand2 aria-hidden className="size-4" /> Create an example
          </Button>
          <Button onClick={() => setOpen(true)} disabled={full} data-testid="new-object">
            <Plus aria-hidden className="size-4" /> New object
          </Button>
        </div>
      </div>

      {error ? (
        <p role="alert" className="mt-4 text-sm text-danger">
          {error}
        </p>
      ) : null}

      <section aria-labelledby="custom-h" className="mt-8">
        <h2 id="custom-h" className="text-lg font-semibold">
          Custom objects
        </h2>
        {rows === null ? (
          <p role="status" className="mt-2 text-muted-foreground">
            Loading…
          </p>
        ) : rows.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground" data-testid="no-objects">
            None yet. Create one, or start from the example.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table
              className="w-full min-w-[32rem] border-collapse text-sm"
              data-testid="custom-objects"
            >
              <caption className="sr-only">Custom objects</caption>
              <thead>
                <tr className="border-b border-border text-left">
                  <th scope="col" className="py-2 pr-3 font-semibold">
                    Object
                  </th>
                  <th scope="col" className="py-2 pr-3 font-semibold">
                    API name
                  </th>
                  <th scope="col" className="py-2 pr-3 text-right font-semibold">
                    Fields
                  </th>
                  <th scope="col" className="py-2 pr-3 text-right font-semibold">
                    Records
                  </th>
                  <th scope="col" className="py-2 font-semibold">
                    <span className="sr-only">Open</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-border hover:bg-muted/60">
                    <th scope="row" className="py-2.5 pr-3 text-left font-medium">
                      <Link
                        href={`/quote-to-cash/admin/objects/${r.id}`}
                        className="text-link underline"
                      >
                        {r.label}
                      </Link>
                    </th>
                    <td className="py-2.5 pr-3 font-mono text-xs">{r.api}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{r.fields.length}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{r.recordCount}</td>
                    <td className="py-2.5 text-right">
                      <Link
                        href={`/quote-to-cash/objects/${r.api}`}
                        className={buttonVariants({ variant: "outline", size: "sm" })}
                      >
                        View records
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="std-h" className="mt-10">
        <h2 id="std-h" className="flex items-center gap-2 text-lg font-semibold">
          <Boxes aria-hidden className="size-5" /> Standard objects
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Part of the quote-to-cash flow. Their fields and rules are built in.
        </p>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {STANDARD_OBJECTS.map(([name, key, desc]) => (
            <li key={key} className="rounded-xl border border-border bg-card p-3">
              <Link
                href={STANDARD_NAV.find((n) => n.key === key)!.href}
                className="font-medium text-link underline"
              >
                {name}
              </Link>
              <p className="mt-0.5 text-xs text-muted-foreground">{desc}</p>
            </li>
          ))}
        </ul>
      </section>

      <Dialog open={open} onClose={() => setOpen(false)} title="New custom object">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void create({
              api,
              label: label.trim(),
              plural: plural.trim() || label.trim(),
              description,
            });
          }}
        >
          <Field
            id="obj-label"
            label="Label (singular)"
            hint="What one record is called, like Installation."
          >
            {(a) => (
              <Input
                {...a}
                value={label}
                maxLength={40}
                onChange={(e) => {
                  setLabel(e.target.value);
                  if (!pluralTouched)
                    setPlural(e.target.value.trim() ? `${e.target.value.trim()}s` : "");
                }}
              />
            )}
          </Field>
          <Field
            id="obj-plural"
            label="Plural label"
            hint="Used for the list page and the sidebar tab."
          >
            {(a) => (
              <Input
                {...a}
                value={plural}
                maxLength={40}
                onChange={(e) => {
                  setPlural(e.target.value);
                  setPluralTouched(true);
                }}
              />
            )}
          </Field>
          <Field id="obj-desc" label="Description (optional)">
            {(a) => (
              <Input
                {...a}
                value={description}
                maxLength={300}
                onChange={(e) => setDescription(e.target.value)}
              />
            )}
          </Field>
          <p className="text-xs text-muted-foreground">
            API name: <code className="font-mono">{api || "…"}</code>. It cannot change later.
          </p>
          {formError ? (
            <p role="alert" className="text-sm text-danger">
              {formError}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || api.length < 2 || !label.trim()}>
              {busy ? "Creating…" : "Create object"}
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
