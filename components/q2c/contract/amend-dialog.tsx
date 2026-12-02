"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Amendment, AmendmentMode } from "@/lib/amendments/types";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import type { Contract } from "@/lib/contracts/types";

/** Choose how to amend an active contract: its terms (redline against the signed text) or its line items. */
export function AmendDialog({ contract, onClose }: { contract: Contract; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [mode, setMode] = useState<AmendmentMode>("lines");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [existing, setExisting] = useState<{
    amendmentId: string;
    contractId: string | null;
  } | null>(null);

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      const a = await apiFetch<Amendment>(`/api/v1/contracts/${contract.id}/amendments`, {
        method: "POST",
        body: { mode },
      });
      router.push(
        a.mode === "terms" && a.contractId
          ? `/quote-to-cash/contracts/${a.contractId}`
          : `/quote-to-cash/amendments/${a.id}`,
      );
    } catch (e) {
      if (e instanceof ApiClientError && e.body?.error.code === "amendment_in_progress") {
        setExisting(e.body.error.details as { amendmentId: string; contractId: string | null });
      }
      setError(e instanceof Error ? e.message : "Could not start the amendment");
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="amend-title"
      onClose={onClose}
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-xl border border-border bg-card p-0 text-foreground shadow-xl backdrop:bg-black/50"
      data-testid="amend-dialog"
    >
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          void start();
        }}
        className="grid gap-4 p-6"
      >
        <h2 id="amend-title" className="text-xl font-semibold">
          Amend {contract.number}
        </h2>
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-semibold">What do you want to amend?</legend>
          {(
            [
              [
                "lines",
                "Amend line items",
                "Add, remove or change items. See what has been sold, with prorated, co-termed pricing.",
              ],
              [
                "terms",
                "Amend contract terms",
                "Edit the contract text. Your edits appear as redlines against the signed version.",
              ],
            ] as const
          ).map(([value, label, help]) => (
            <label
              key={value}
              className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 has-[:checked]:border-primary has-[:checked]:ring-1 has-[:checked]:ring-primary"
            >
              <input
                type="radio"
                name="amend-mode"
                value={value}
                checked={mode === value}
                onChange={() => setMode(value)}
                className="mt-1 size-4 accent-[var(--primary)]"
              />
              <span>
                <span className="block text-sm font-medium">{label}</span>
                <span className="block text-xs text-muted-foreground">{help}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <div aria-live="polite" className="min-h-5 text-sm">
          {error ? (
            <p role="alert" className="text-danger">
              {error}
            </p>
          ) : null}
          {existing ? (
            <Link
              className="text-link underline"
              href={
                existing.contractId
                  ? `/quote-to-cash/contracts/${existing.contractId}`
                  : `/quote-to-cash/amendments/${existing.amendmentId}`
              }
            >
              Continue the open amendment
            </Link>
          ) : null}
        </div>
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={() => ref.current?.close()}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? "Starting…" : "Start amendment"}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
