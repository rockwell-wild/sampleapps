"use client";

import { useState } from "react";
import { apiFetch } from "@/lib/api/client";
import { useAccess } from "./use-access";

/** Change owner, for managers and administrators. Moving an account can bring its orders and contracts along. */
export function OwnerControl({
  kind,
  id,
  ownerId,
}: {
  kind: "account" | "order" | "contract";
  id: string;
  ownerId: string | undefined;
}) {
  const { access, can } = useAccess();
  const [cascade, setCascade] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!access || !can("records:edit_all")) return null;

  async function change(owner: string) {
    setBusy(true);
    try {
      await apiFetch("/api/v1/owner", {
        method: "POST",
        body: { kind, id, owner, ...(kind === "account" ? { cascade } : {}) },
      });
      // The page holds the old owner in several places, so load it again.
      window.location.reload();
    } catch {
      // apiFetch already explains a refusal in a toast.
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex items-center gap-2 text-sm" data-testid="owner-control">
      <label className="inline-flex items-center gap-1.5">
        <span className="text-muted-foreground">Owner</span>
        <select
          aria-label={`Change ${kind} owner`}
          value={ownerId ?? ""}
          disabled={busy}
          onChange={(e) => void change(e.target.value)}
          className="h-8 rounded-lg border border-border bg-card px-2 text-sm"
        >
          {ownerId ? null : <option value="">Unassigned</option>}
          {access.users
            .filter((u) => u.profile !== "readonly")
            .map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
        </select>
      </label>
      {kind === "account" ? (
        <label className="inline-flex items-center gap-1.5 text-muted-foreground">
          <input
            type="checkbox"
            className="size-4"
            checked={cascade}
            onChange={(e) => setCascade(e.target.checked)}
          />
          with its orders and contracts
        </label>
      ) : null}
    </span>
  );
}
