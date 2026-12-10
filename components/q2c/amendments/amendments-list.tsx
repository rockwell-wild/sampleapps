"use client";

import { StatusChip } from "@/components/ui/status-chip";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { DataList, type BulkAction, type Column } from "@/components/q2c/data-list";
import { useAccountNames } from "@/components/q2c/use-account-names";
import { apiFetch, apiFetchAll } from "@/lib/api/client";
import type { Amendment } from "@/lib/amendments/types";
import { formatMoney, toUsdMinor } from "@/lib/money";
import { ListStatus } from "@/components/q2c/list-status";

export function AmendmentsList() {
  const [rows, setRows] = useState<Amendment[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const names = useAccountNames();
  const load = () =>
    apiFetchAll<Amendment>("/api/v1/amendments")
      .then((r) => setRows(r.data))
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load amendments"));
  useEffect(() => {
    void load();
  }, []);
  const bulk: BulkAction<Amendment>[] = [
    {
      id: "documents",
      label: "Create documents",
      eligible: (a) => a.status === "draft" && !a.contractId && a.ops.length > 0,
      confirm: (n) =>
        `Create the amendment document for ${n} draft${n === 1 ? "" : "s"}? The changes are then locked into each document.`,
      run: async (list) => {
        let ok = 0;
        for (const a of list) {
          try {
            await apiFetch(`/api/v1/amendments/${a.id}/contract`, { method: "POST" });
            ok++;
          } catch {
            /* counted below */
          }
        }
        await load();
        return `${ok} document${ok === 1 ? "" : "s"} created${ok < list.length ? `, ${list.length - ok} could not be created` : ""}.`;
      },
    },
  ];
  const columns: Column<Amendment>[] = [
    {
      id: "number",
      header: "Amendment",
      sort: (a) => a.number,
      cell: (a) => (
        <Link href={`/quote-to-cash/amendments/${a.id}`} className="text-link underline">
          {a.number}
        </Link>
      ),
    },
    {
      id: "type",
      header: "Type",
      sort: (a) => a.mode,
      text: (a) => (a.mode === "terms" ? "Contract terms" : "Line items"),
      cell: (a) => (a.mode === "terms" ? "Contract terms" : "Line items"),
    },
    {
      id: "account",
      header: "Account",
      optional: true,
      sort: (a) => names[a.accountId] ?? "",
      cell: (a) => names[a.accountId] ?? "",
    },
    {
      id: "effective",
      header: "Effective",
      sort: (a) => a.effectiveDate,
      cell: (a) => a.effectiveDate,
    },
    {
      id: "net",
      header: "Net change",
      align: "right",
      sort: (a) => (a.delta ? toUsdMinor(a.delta.totalMinor, a.delta.currency) : 0),
      text: (a) => (a.delta ? formatMoney(a.delta.totalMinor, a.delta.currency) : "n/a"),
      cell: (a) => (a.delta ? formatMoney(a.delta.totalMinor, a.delta.currency) : "n/a"),
    },
    {
      id: "status",
      header: "Status",
      sort: (a) => a.status,
      text: (a) => (a.status === "active" ? "Applied" : "Draft"),
      cell: (a) => <StatusChip status={a.status === "active" ? "Applied" : "Draft"} />,
    },
  ];

  return (
    <>
      <Breadcrumbs items={[{ label: "Quote-to-Cash" }, { label: "Amendments" }]} />
      <h1 className="text-2xl font-semibold tracking-tight">Amendments</h1>
      <ListStatus
        loading={rows === null}
        error={error}
        noun="amendments"
        onRetry={() => {
          setError(null);
          void load();
        }}
      />
      {rows && rows.length === 0 ? (
        <div className="mt-6 max-w-xl rounded-2xl border border-border bg-card p-6">
          <h2 className="text-base font-semibold">No amendments yet</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            An amendment changes what a customer bought after signing: quantities, upgrades or
            removals, prorated for the rest of the term. Start one from a signed contract.
          </p>
          <Link
            href="/quote-to-cash/contracts"
            className="mt-4 inline-flex h-8 items-center rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground"
          >
            Go to contracts
          </Link>
        </div>
      ) : null}
      {rows && rows.length > 0 ? (
        <DataList
          storageKey="amendments"
          rows={rows}
          columns={columns}
          rowKey={(a) => a.id}
          caption="Amendments in this demo session"
          exportName="amendments"
          bulk={bulk}
          defaultSort={{ id: "number", dir: "asc" }}
          filter={{
            label: "Filter by status",
            get: (a) => a.status,
            options: [
              { value: "draft", label: "Draft" },
              { value: "active", label: "Applied" },
            ],
          }}
        />
      ) : null}
    </>
  );
}
