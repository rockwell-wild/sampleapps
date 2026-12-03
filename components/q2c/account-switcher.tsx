"use client";

import { useEffect, useState } from "react";
import { Check, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Account } from "@/lib/accounts/schema";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import type { Order } from "@/lib/orders/types";
import { cn } from "@/lib/utils";

/** Lists every account created in this demo session so earlier ones can be reopened. */
export function AccountSwitcher({
  currentId,
  refreshKey,
  onSelect,
}: {
  currentId: string;
  refreshKey: number;
  onSelect: (a: Account) => void;
}) {
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let off = false;
    Promise.all([
      apiFetch<{ data: Account[] }>("/api/v1/accounts"),
      apiFetch<{ data: Order[] }>("/api/v1/orders"),
    ])
      .then(([a, o]) => {
        if (off) return;
        setAccounts(a.data);
        setOrders(o.data);
      })
      .catch(() => !off && setError("Could not load your accounts."));
    return () => {
      off = true;
    };
  }, [currentId, refreshKey]);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const a = await apiFetch<Account>("/api/v1/accounts", { method: "POST", body: {} });
      onSelect(a);
    } catch (e) {
      setError(
        e instanceof ApiClientError && e.status === 409
          ? "You have reached the limit of 20 accounts in this demo."
          : "Could not create an account.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="accounts-h" className="mb-5 min-h-48 max-w-3xl sm:min-h-28">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="accounts-h" className="text-lg font-semibold">
          Your accounts
        </h2>
        <Button type="button" variant="outline" size="sm" onClick={create} disabled={busy}>
          <Plus aria-hidden className="size-4" /> New account
        </Button>
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div
        role="region"
        aria-label="Accounts, scrollable"
        tabIndex={0}
        className="mt-3 max-h-40 overflow-y-auto"
      >
        <ul className="grid gap-2 sm:grid-cols-2" aria-label="Accounts in this session">
          {accounts?.map((a) => {
            const n = orders.filter((o) => o.accountId === a.id).length;
            const current = a.id === currentId;
            return (
              <li key={a.id}>
                <button
                  type="button"
                  onClick={() => !current && onSelect(a)}
                  aria-current={current ? "true" : undefined}
                  className={cn(
                    "flex w-full items-start justify-between gap-3 rounded-lg border p-3 text-left",
                    current ? "border-primary bg-muted" : "border-border bg-card hover:bg-muted",
                  )}
                >
                  <span>
                    <span className="block font-medium">{a.name}</span>
                    <span className="block text-sm text-muted-foreground">
                      {a.industry} · {a.currency} · {n} order{n === 1 ? "" : "s"}
                    </span>
                  </span>
                  {current ? (
                    <span className="flex items-center gap-1 text-sm font-medium">
                      <Check aria-hidden className="size-4" /> Current
                    </span>
                  ) : (
                    <span className="text-sm text-link underline">Open</span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

/** Reserves the switcher's space while the account loads, so the page does not jump when it appears. */
export function AccountSwitcherPlaceholder() {
  return <div aria-hidden className="mb-5 min-h-48 max-w-3xl sm:min-h-28" />;
}
