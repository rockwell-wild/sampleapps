"use client";

import { StatusChip } from "@/components/ui/status-chip";
import Link from "next/link";
import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api/client";
import type { RelatedItem, RelatedType } from "@/lib/api/endpoints/related";

/** Cross-links derived from foreign keys. `refreshKey` lets a page re-fetch after it changes something. */
export function RelatedRecords({
  type,
  id,
  refreshKey = 0,
}: {
  type: RelatedType;
  id: string;
  refreshKey?: number;
}) {
  const [items, setItems] = useState<RelatedItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiFetch<{ data: RelatedItem[] }>(`/api/v1/related?type=${type}&id=${id}`)
      .then((r) => !cancelled && setItems(r.data))
      .catch(
        (e) =>
          !cancelled && setError(e instanceof Error ? e.message : "Could not load related records"),
      );
    return () => {
      cancelled = true;
    };
  }, [type, id, refreshKey]);

  return (
    <section
      aria-labelledby={`related-${id}`}
      className="rounded-xl border border-border bg-card p-4"
      data-testid="related-records"
    >
      <h2 id={`related-${id}`} className="text-base font-semibold">
        Related records
      </h2>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      ) : null}
      {items && items.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">Nothing linked yet.</p>
      ) : null}
      {items?.length ? (
        <ul className="mt-2 grid gap-1.5 text-sm">
          {items.map((r) => (
            <li key={`${r.type}-${r.id}`} className="flex flex-wrap items-center gap-2">
              <span className="w-16 text-xs text-muted-foreground">{r.relation}</span>
              <Link href={r.href} className="text-link underline underline-offset-2">
                {r.label}
              </Link>
              {r.status ? (
                <StatusChip
                  status={r.status.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())}
                />
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
