"use client";

import { useAccess } from "@/components/q2c/access/use-access";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import { useToasts } from "@/lib/q2c/toasts";

const PATH = { account: "accounts", order: "orders", contract: "contracts" } as const;

/** Move a record to the recycle bin after a confirmation, then offer Undo. Nothing is destroyed. */
export function DeleteRecord({
  kind,
  id,
  label,
  consequence,
  after,
}: {
  kind: keyof typeof PATH;
  id: string;
  label: string;
  /** What else goes with it, shown in the confirmation. */
  consequence?: string;
  /** Where to go once it is deleted. */
  after: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const push = useToasts((s) => s.push);
  const { can } = useAccess();

  async function run() {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/v1/${PATH[kind]}/${id}`, { method: "DELETE" });
      setOpen(false);
      push({
        message: `${label} moved to the recycle bin.`,
        action: {
          label: "Undo",
          run: async () => {
            try {
              await apiFetch(`/api/v1/bin/${kind}/${id}/restore`, { method: "POST" });
              push({ message: `${label} restored.` });
            } catch (e) {
              push({ message: e instanceof Error ? e.message : "Could not restore." });
            }
          },
        },
      });
      if (kind === "account") window.location.assign(after);
      else router.push(after);
    } catch (e) {
      setError(
        e instanceof ApiClientError || e instanceof Error
          ? e.message
          : "Could not delete this record.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (!can(`${kind}:delete`)) return null;
  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        <Trash2 aria-hidden className="size-4" />
        Delete
        <span className="sr-only"> {label}</span>
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={`Delete ${label}?`}>
        <p className="text-sm">
          {label} moves to the recycle bin. You can restore it from there until the bin is emptied
          or this demo session ends.
          {consequence ? ` ${consequence}` : ""}
        </p>
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button type="button" onClick={run} disabled={busy}>
            {busy ? "Deleting…" : "Move to recycle bin"}
          </Button>
        </div>
      </Dialog>
    </>
  );
}
