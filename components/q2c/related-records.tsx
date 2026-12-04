"use client";

import { SelectBox } from "@/components/ui/select-box";
import { StatusChip } from "@/components/ui/status-chip";
import Link from "next/link";
import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api/client";
import { SelectionBar } from "@/components/q2c/selection-bar";
import type { RelatedItem, RelatedType } from "@/lib/api/endpoints/related";
import { downloadCsv } from "@/lib/download";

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
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const keyOf = (r: RelatedItem) => `${r.type}:${r.id}`;
  const chosen = (items ?? []).filter((r) => picked.has(keyOf(r)));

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
            <li
              key={`${r.type}-${r.id}`}
              className={`group/row grid items-center gap-2 ${items.length > 1 ? "grid-cols-[1rem_4.5rem_minmax(0,1fr)_auto]" : "grid-cols-[4.5rem_minmax(0,1fr)_auto]"}`}
            >
              {items.length > 1 ? (
                <SelectBox
                  always={picked.size > 0}
                  checked={picked.has(keyOf(r))}
                  onChange={() =>
                    setPicked((p) => {
                      const n = new Set(p);
                      if (n.has(keyOf(r))) n.delete(keyOf(r));
                      else n.add(keyOf(r));
                      return n;
                    })
                  }
                  aria-label={`Select ${r.relation} ${r.label}`}
                />
              ) : null}
              <span className="text-xs text-muted-foreground">{r.relation}</span>
              <Link
                href={r.href}
                className="min-w-0 break-words text-link underline underline-offset-2"
              >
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
      {items && items.length > 1 ? (
        <SelectionBar
          testId="related-bulk"
          count={chosen.length}
          onClear={() => setPicked(new Set())}
          actions={[
            {
              id: "tasks",
              label: "Create tasks",
              run: async () => {
                let ok = 0;
                for (const r of chosen) {
                  try {
                    await apiFetch("/api/v1/tasks", {
                      method: "POST",
                      body: {
                        title: `Follow up: ${r.relation} ${r.label}`,
                        link: { kind: r.type, id: r.id },
                      },
                    });
                    ok++;
                  } catch {
                    /* counted below */
                  }
                }
                setPicked(new Set());
                return `${ok} task${ok === 1 ? "" : "s"} created${ok < chosen.length ? `, ${chosen.length - ok} could not be created` : ""}. See Tasks.`;
              },
            },
            {
              id: "export",
              label: "Export CSV",
              run: () => {
                downloadCsv(
                  "related-records",
                  ["Relation", "Type", "Record", "Status", "Link"],
                  chosen.map((r) => [r.relation, r.type, r.label, r.status ?? "", r.href]),
                );
                return `${chosen.length} exported.`;
              },
            },
          ]}
        />
      ) : null}
    </section>
  );
}
