"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  FileSignature,
  ListOrdered,
  PackageCheck,
  UserRound,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { SelectBox } from "@/components/ui/select-box";
import { StatusChip } from "@/components/ui/status-chip";
import { SelectionBar } from "@/components/q2c/selection-bar";
import { apiFetch } from "@/lib/api/client";
import type { RelatedItem, RelatedType } from "@/lib/api/endpoints/related";
import { downloadCsv } from "@/lib/download";

/** One related list per record type, in the order a deal moves, with the icon its tab uses. */
const LISTS: Record<
  RelatedType,
  { title: string; one: string; relation: string; icon: LucideIcon; tone: string; href: string }
> = {
  account: {
    title: "Accounts",
    one: "account",
    relation: "Account",
    icon: UserRound,
    tone: "bg-[#7f8de1]",
    href: "/quote-to-cash/accounts",
  },
  order: {
    title: "Orders",
    one: "order",
    relation: "Order",
    icon: ListOrdered,
    tone: "bg-[#2e844a]",
    href: "/quote-to-cash/orders",
  },
  contract: {
    title: "Contracts",
    one: "contract",
    relation: "Contract",
    icon: FileSignature,
    tone: "bg-[#c23934]",
    href: "/quote-to-cash/contracts",
  },
  amendment: {
    title: "Amendments",
    one: "amendment",
    relation: "Amendment",
    icon: Wrench,
    tone: "bg-[#8a6100]",
    href: "/quote-to-cash/amendments",
  },
  asset: {
    title: "Assets",
    one: "asset",
    relation: "Asset",
    icon: PackageCheck,
    tone: "bg-[#0b6bcb]",
    href: "/quote-to-cash/assets",
  },
};

/** The lists each record shows even when empty, as a CRM record page does; anything else shows when present. */
const EXPECTED: Record<RelatedType, RelatedType[]> = {
  account: ["order", "contract", "amendment", "asset"],
  order: ["account", "contract", "asset"],
  contract: ["account", "order", "amendment", "asset"],
  asset: ["account", "order", "contract", "amendment"],
  amendment: ["account", "contract", "asset"],
};
const ORDER: RelatedType[] = ["account", "order", "contract", "amendment", "asset"];

const statusText = (s: string) => s.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

/**
 * Related lists, CRM style: quick links with counts at the top, then one list per record type with its
 * icon, count, rows and a View all link. Rows come from foreign keys (`/api/v1/related`), each with its
 * status and one line of key facts. `refreshKey` lets a page re-fetch after it changes something.
 */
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
  const selectable = (items?.length ?? 0) > 1;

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

  const groups = ORDER.filter(
    (t) => EXPECTED[type].includes(t) || (items ?? []).some((r) => r.type === t),
  ).map((t) => ({ t, rows: (items ?? []).filter((r) => r.type === t) }));
  const anchor = (t: RelatedType) => `related-${id}-${t}`;

  return (
    <section
      aria-labelledby={`related-${id}`}
      className="rounded-xl border border-border bg-card"
      data-testid="related-records"
    >
      <div className="border-b border-border px-4 pb-3 pt-4">
        <h2 id={`related-${id}`} className="text-base font-semibold">
          Related
        </h2>
        {items ? (
          <nav aria-label="Related list quick links" className="mt-2">
            <ul
              className="flex flex-wrap gap-x-3 gap-y-1.5 text-sm"
              data-testid="related-quick-links"
            >
              {groups.map(({ t, rows }) => {
                const L = LISTS[t];
                return (
                  <li key={t}>
                    <a
                      href={`#${anchor(t)}`}
                      className="inline-flex items-center gap-1.5 text-link hover:underline"
                    >
                      <span
                        aria-hidden
                        className={`inline-flex size-4 items-center justify-center rounded ${L.tone}`}
                      >
                        <L.icon className="size-3 text-white" />
                      </span>
                      {L.title} ({rows.length})
                    </a>
                  </li>
                );
              })}
            </ul>
          </nav>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="px-4 py-3 text-sm text-danger">
          {error}
        </p>
      ) : null}
      {!items && !error ? (
        <p role="status" className="px-4 py-3 text-sm text-muted-foreground">
          Loading related records…
        </p>
      ) : null}
      {items ? (
        <div className="grid gap-3 p-3">
          {groups.map(({ t, rows }) => {
            const L = LISTS[t];
            return (
              <article
                key={t}
                id={anchor(t)}
                aria-labelledby={`${anchor(t)}-h`}
                className="scroll-mt-24 overflow-hidden rounded-lg border border-border"
                data-testid={`related-list-${t}`}
              >
                <header className="flex items-center gap-2 bg-muted/60 px-3 py-2">
                  <span
                    aria-hidden
                    className={`inline-flex size-6 shrink-0 items-center justify-center rounded ${L.tone}`}
                  >
                    <L.icon className="size-3.5 text-white" />
                  </span>
                  <h3 id={`${anchor(t)}-h`} className="text-sm font-semibold">
                    {L.title} ({rows.length})
                  </h3>
                  <Link
                    href={L.href}
                    className="ml-auto text-xs text-link hover:underline"
                    aria-label={`View all ${L.title.toLowerCase()}`}
                  >
                    View all
                  </Link>
                </header>
                {rows.length === 0 ? (
                  <p className="px-3 py-2 text-sm text-muted-foreground">
                    No {L.title.toLowerCase()} yet.
                  </p>
                ) : (
                  <ul className="divide-y divide-border">
                    {rows.map((r) => (
                      <li
                        key={keyOf(r)}
                        className="group/row flex items-start gap-2 px-3 py-2 text-sm"
                      >
                        {selectable ? (
                          <span className="pt-0.5">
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
                          </span>
                        ) : null}
                        <span className="min-w-0 flex-1">
                          <span className="flex items-start justify-between gap-2">
                            <Link
                              href={r.href}
                              className="min-w-0 break-words font-medium text-link hover:underline"
                            >
                              {r.label}
                            </Link>
                            {r.status ? <StatusChip status={statusText(r.status)} /> : null}
                          </span>
                          {r.relation !== L.relation || r.detail ? (
                            <span className="mt-0.5 block text-xs text-muted-foreground">
                              {r.relation !== L.relation ? (
                                <span className="font-medium text-foreground">{r.relation}</span>
                              ) : null}
                              {r.relation !== L.relation && r.detail ? " · " : null}
                              {r.detail}
                            </span>
                          ) : null}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            );
          })}
        </div>
      ) : null}
      {selectable ? (
        <div className="px-4 pb-3">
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
                    ["Relation", "Type", "Record", "Status", "Details", "Link"],
                    chosen.map((r) => [
                      r.relation,
                      r.type,
                      r.label,
                      r.status ?? "",
                      r.detail ?? "",
                      r.href,
                    ]),
                  );
                  return `${chosen.length} exported.`;
                },
              },
            ]}
          />
        </div>
      ) : null}
    </section>
  );
}
