"use client";

import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { notifyAccessChanged, useAccess } from "@/components/q2c/access/use-access";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/field";
import { apiFetch } from "@/lib/api/client";
import {
  ACTIONS,
  MAX_PERMISSION_SETS,
  RESOURCES,
  SPECIALS,
  effectivePermissions,
  type PermissionSet,
  type Resource,
} from "@/lib/access/model";

const RESOURCE_KEYS = Object.keys(RESOURCES) as Resource[];

/** A resource-by-action grid. Read only when `onToggle` is not given. */
function Matrix({
  granted,
  onToggle,
  name,
}: {
  granted: Set<string>;
  onToggle?: (permission: string) => void;
  name: string;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[22rem] border-collapse text-sm">
        <caption className="sr-only">{name}</caption>
        <thead>
          <tr className="border-b border-border text-left">
            <th scope="col" className="py-1.5 pr-3 font-semibold">
              Object
            </th>
            {ACTIONS.map((a) => (
              <th key={a} scope="col" className="px-2 py-1.5 text-center font-semibold capitalize">
                {a}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {RESOURCE_KEYS.map((r) => (
            <tr key={r} className="border-b border-border">
              <th scope="row" className="py-1.5 pr-3 text-left font-normal">
                {RESOURCES[r]}
              </th>
              {ACTIONS.map((a) => {
                const p = `${r}:${a}`;
                return (
                  <td key={a} className="px-2 py-1.5 text-center">
                    {onToggle ? (
                      <input
                        type="checkbox"
                        className="size-4"
                        aria-label={`${a} ${RESOURCES[r]}`}
                        checked={granted.has(p)}
                        onChange={() => onToggle(p)}
                      />
                    ) : granted.has(p) ? (
                      <span aria-label="Allowed">Yes</span>
                    ) : (
                      <span aria-label="Not allowed" className="text-muted-foreground">
                        -
                      </span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="mt-2 grid gap-1 text-sm">
        {(Object.keys(SPECIALS) as (keyof typeof SPECIALS)[]).map((p) => (
          <li key={p} className="flex items-center gap-2">
            {onToggle ? (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={granted.has(p)}
                  onChange={() => onToggle(p)}
                />
                {SPECIALS[p]}
              </label>
            ) : (
              <>
                <span className="w-8" aria-label={granted.has(p) ? "Allowed" : "Not allowed"}>
                  {granted.has(p) ? "Yes" : "-"}
                </span>
                {SPECIALS[p]}
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Admin, Profiles and permission sets: who can do what, and the Run as controls that prove it. */
export function AccessManager() {
  const { access, reload, can } = useAccess();
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{
    id: string | null;
    name: string;
    description: string;
    permissions: Set<string>;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      notifyAccessChanged();
      await reload();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
      return false;
    } finally {
      setBusy(false);
    }
  }

  function toggleAssigned(id: string) {
    if (!access) return;
    const sets = access.sets.includes(id)
      ? access.sets.filter((x) => x !== id)
      : [...access.sets, id];
    void run(() =>
      apiFetch("/api/v1/access", { method: "PUT", body: { profile: access.profile, sets } }),
    );
  }

  async function save() {
    if (!editing) return;
    const body = {
      name: editing.name,
      description: editing.description,
      permissions: [...editing.permissions],
    };
    const ok = await run(() =>
      editing.id
        ? apiFetch(`/api/v1/access/permission-sets/${editing.id}`, { method: "PATCH", body })
        : apiFetch("/api/v1/access/permission-sets", { method: "POST", body }),
    );
    if (ok) setEditing(null);
  }

  const crumbs = (
    <Breadcrumbs
      items={[
        { label: "Quote-to-Cash" },
        { label: "Admin", href: "/quote-to-cash/admin" },
        { label: "Profiles and permission sets" },
      ]}
    />
  );
  if (!access)
    return (
      <>
        {crumbs}
        <p role="status" className="text-muted-foreground">
          Loading…
        </p>
      </>
    );
  if (!can("setup:manage"))
    return (
      <>
        {crumbs}
        <h1 className="text-2xl font-semibold tracking-tight">Profiles and permission sets</h1>
        <p role="alert" className="mt-3 max-w-xl text-sm" data-testid="no-setup">
          Your current profile cannot change setup. Use Run as in the top bar to switch back to
          System Administrator.
        </p>
      </>
    );

  const current = access.profiles.find((p) => p.id === access.profile)!;
  const effective = new Set(access.permissions);
  const forProfile = (id: string, sets: PermissionSet[] = []) =>
    effectivePermissions({ profile: id, sets: sets.map((s) => s.id) }, sets);

  return (
    <>
      {crumbs}
      <h1 className="text-2xl font-semibold tracking-tight">Profiles and permission sets</h1>
      <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
        A profile is the baseline for a kind of user. Permission sets add to it without changing the
        profile. Choose who you are with <strong>Run as</strong> in the top bar: every API call, the
        assistant included, is then checked against it.
      </p>
      {error ? (
        <p role="alert" className="mt-3 text-sm text-danger">
          {error}
        </p>
      ) : null}

      <section
        aria-labelledby="now-h"
        className="mt-6 rounded-2xl border border-border bg-card p-5"
      >
        <h2 id="now-h" className="text-lg font-semibold">
          Running as {access.users.find((u) => u.id === access.user)?.name}, {current.label}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">{current.description}</p>
        <p className="mt-3 text-sm" data-testid="effective-count">
          {effective.size} of {Object.keys(SPECIALS).length + RESOURCE_KEYS.length * ACTIONS.length}{" "}
          permissions in effect.
        </p>
        {access.permissionSets.length ? (
          <fieldset className="mt-3">
            <legend className="text-sm font-medium">Permission sets assigned to you</legend>
            <ul className="mt-1 grid gap-1">
              {access.permissionSets.map((s) => (
                <li key={s.id}>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="size-4"
                      checked={access.sets.includes(s.id)}
                      disabled={busy}
                      onChange={() => toggleAssigned(s.id)}
                    />
                    {s.name}
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
        ) : null}
      </section>

      <section aria-labelledby="prof-h" className="mt-8">
        <h2 id="prof-h" className="text-lg font-semibold">
          Profiles
        </h2>
        <ul className="mt-3 grid gap-3 lg:grid-cols-2">
          {access.profiles.map((p) => (
            <li key={p.id} className="rounded-2xl border border-border bg-card p-4">
              <h3 className="font-semibold">{p.label}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{p.description}</p>
              <details className="mt-3">
                <summary className="cursor-pointer text-sm text-link underline">
                  Show permissions
                </summary>
                <div className="mt-2">
                  <Matrix granted={forProfile(p.id)} name={`${p.label} permissions`} />
                </div>
              </details>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="people-h" className="mt-8">
        <h2 id="people-h" className="text-lg font-semibold">
          People
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Each person has one profile. Records they create are theirs: others can read them, but
          only the owner, a manager or an administrator can change them.
        </p>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3" data-testid="people">
          {access.users.map((u) => (
            <li key={u.id} className="rounded-xl border border-border bg-card px-4 py-3 text-sm">
              <span className="font-medium">{u.name}</span>
              <span className="block text-muted-foreground">
                {access.profiles.find((p) => p.id === u.profile)?.label}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="sets-h" className="mt-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="sets-h" className="text-lg font-semibold">
            Permission sets
          </h2>
          <Button
            disabled={access.permissionSets.length >= MAX_PERMISSION_SETS}
            onClick={() =>
              setEditing({ id: null, name: "", description: "", permissions: new Set() })
            }
            data-testid="new-permset"
          >
            <Plus aria-hidden className="size-4" /> New permission set
          </Button>
        </div>
        {access.permissionSets.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground" data-testid="no-permsets">
            None yet. A set could let Sales Reps export data, or let Read Only users edit tasks.
          </p>
        ) : (
          <ul className="mt-3 grid gap-3 lg:grid-cols-2" data-testid="permsets">
            {access.permissionSets.map((s) => (
              <li key={s.id} className="rounded-2xl border border-border bg-card p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-semibold">{s.name}</h3>
                    {s.description ? (
                      <p className="mt-1 text-sm text-muted-foreground">{s.description}</p>
                    ) : null}
                    <p className="mt-1 text-sm">
                      {s.permissions.length} permission{s.permissions.length === 1 ? "" : "s"}
                    </p>
                  </div>
                  <div className="flex gap-1">
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={`Edit ${s.name}`}
                      onClick={() =>
                        setEditing({
                          id: s.id,
                          name: s.name,
                          description: s.description,
                          permissions: new Set(s.permissions),
                        })
                      }
                    >
                      <Pencil aria-hidden className="size-4" />
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={`Delete ${s.name}`}
                      disabled={busy}
                      onClick={() =>
                        void run(() =>
                          apiFetch(`/api/v1/access/permission-sets/${s.id}`, { method: "DELETE" }),
                        )
                      }
                    >
                      <Trash2 aria-hidden className="size-4" />
                    </Button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <Dialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing?.id ? "Edit permission set" : "New permission set"}
        className="w-[min(94vw,40rem)]"
      >
        {editing ? (
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <Field id="ps-name" label="Name">
              {(a) => (
                <Input
                  {...a}
                  value={editing.name}
                  maxLength={40}
                  required
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                />
              )}
            </Field>
            <Field id="ps-desc" label="Description">
              {(a) => (
                <Input
                  {...a}
                  value={editing.description}
                  maxLength={200}
                  onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                />
              )}
            </Field>
            <Matrix
              name="Permissions in this set"
              granted={editing.permissions}
              onToggle={(p) => {
                const next = new Set(editing.permissions);
                if (next.has(p)) next.delete(p);
                else next.add(p);
                setEditing({ ...editing, permissions: next });
              }}
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy || !editing.name.trim()}>
                Save
              </Button>
            </div>
          </form>
        ) : null}
      </Dialog>
    </>
  );
}
