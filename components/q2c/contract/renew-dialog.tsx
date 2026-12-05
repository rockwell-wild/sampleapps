"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import type { Contract } from "@/lib/contracts/types";
import type { Order } from "@/lib/orders/types";

/** Start a renewal quote: a draft order with the contract's current term based items. */
export function RenewDialog({ contract, onClose }: { contract: Contract; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [uplift, setUplift] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  const pct = uplift.trim() === "" ? undefined : Number(uplift);
  const invalid = pct !== undefined && (!Number.isFinite(pct) || pct < 0 || pct > 20);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      const o = await apiFetch<Order>(`/api/v1/contracts/${contract.id}/renewal`, {
        method: "POST",
        body: pct === undefined ? {} : { upliftAnnualBps: Math.round(pct * 100) },
      });
      router.push(`/quote-to-cash/orders/${o.id}`);
    } catch (e) {
      if (e instanceof ApiClientError && e.body?.error.code === "renewal_in_progress") {
        const id = (e.body.error.details as { orderId?: string } | undefined)?.orderId;
        if (id) {
          router.push(`/quote-to-cash/orders/${id}`);
          return;
        }
      }
      if (e instanceof ApiClientError && e.body?.error.code === "already_renewed") {
        const id = (e.body.error.details as { contractId?: string } | undefined)?.contractId;
        if (id) {
          router.push(`/quote-to-cash/contracts/${id}`);
          return;
        }
      }
      setError(e instanceof Error ? e.message : "Could not start the renewal");
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="renew-title"
      onClose={onClose}
      className="m-auto w-[min(30rem,calc(100vw-2rem))] rounded-xl border border-border bg-card p-0 text-foreground shadow-xl backdrop:bg-black/50"
      data-testid="renew-dialog"
    >
      <form method="dialog" onSubmit={(e) => e.preventDefault()} className="grid gap-4 p-5">
        <div>
          <h2 id="renew-title" className="text-lg font-semibold">
            Start a renewal quote
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Creates a draft order with this contract&apos;s subscriptions and other term based items
            at their current quantity and configuration, amendments included. One time items are
            left out. The renewal starts the day the current term ends, so the two never overlap.
          </p>
        </div>
        <Field
          id="renew-uplift"
          label="Yearly uplift (optional)"
          hint="Percent, 0 to 20. Applies to products with a renewal uplift; each product's cap still limits it. Leave empty to use the catalog uplift."
        >
          {(a) => (
            <Input
              {...a}
              inputMode="decimal"
              value={uplift}
              onChange={(e) => setUplift(e.target.value)}
              placeholder="Catalog default"
            />
          )}
        </Field>
        {invalid ? (
          <p role="alert" className="text-sm text-danger">
            Enter a number from 0 to 20.
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => ref.current?.close()}>
            Cancel
          </Button>
          <Button type="button" onClick={() => void start()} disabled={busy || invalid}>
            {busy ? "Starting…" : "Create renewal quote"}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
