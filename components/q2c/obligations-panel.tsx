"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ObligationStatusChip } from "@/components/q2c/obligations-view";
import { apiFetch } from "@/lib/api/client";
import type { LinkKind, ObligationItem } from "@/lib/obligations/types";

/** Obligations linked to one record, shown on its page. `refreshKey` re-fetches after the page changes something. */
export function ObligationsPanel({
  kind,
  id,
  refreshKey = 0,
}: {
  kind: LinkKind;
  id: string;
  refreshKey?: number;
}) {
  const [items, setItems] = useState<ObligationItem[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiFetch<{ data: ObligationItem[] }>(`/api/v1/obligations?kind=${kind}&id=${id}`)
      .then((r) => !cancelled && setItems(r.data))
      .catch(() => !cancelled && setItems([]));
    return () => {
      cancelled = true;
    };
  }, [kind, id, refreshKey]);

  return (
    <section
      aria-labelledby={`obl-${id}`}
      className="rounded-xl border border-border bg-card p-4"
      data-testid="obligations-panel"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h2 id={`obl-${id}`} className="text-base font-semibold">
          Obligations
        </h2>
        <Link
          href="/quote-to-cash/obligations"
          className="inline-flex min-h-6 items-center text-sm text-link underline"
        >
          All obligations
        </Link>
      </div>
      {items && items.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">None linked to this record.</p>
      ) : null}
      {items?.length ? (
        <ul className="mt-2 grid gap-2 text-sm">
          {items.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0">
                <span className="font-mono text-xs text-muted-foreground">{o.number}</span>{" "}
                {o.title}
                {o.dueDate ? (
                  <span className="text-muted-foreground"> · due {o.dueDate}</span>
                ) : null}
              </span>
              <ObligationStatusChip o={o} />
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
