"use client";

import { StatusChip } from "@/components/ui/status-chip";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { DataList, type BulkAction, type Column } from "@/components/q2c/data-list";
import { useAccountNames } from "@/components/q2c/use-account-names";
import { apiFetch, apiFetchAll } from "@/lib/api/client";
import type { Amendment } from "@/lib/amendments/types";
import { MAX_OPS } from "@/lib/amendments/types";
import type { Asset } from "@/lib/assets/types";
import { formatMoney, toUsdMinor } from "@/lib/money";
import { ListStatus } from "@/components/q2c/list-status";

export function AssetsList() {
  const [rows, setRows] = useState<Asset[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const names = useAccountNames();
  const load = () =>
    apiFetchAll<Asset>("/api/v1/assets")
      .then((r) => setRows(r.data))
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load assets"));
  useEffect(() => {
    void load();
  }, []);
  const active = (a: Asset) => a.status === "active";
  const bulk: BulkAction<Asset>[] = [
    {
      id: "review-tasks",
      label: "Create review tasks",
      eligible: active,
      confirm: (n) => `Create a task for each of ${n} asset${n === 1 ? "" : "s"}?`,
      run: async (list) => {
        let ok = 0;
        for (const a of list) {
          try {
            await apiFetch("/api/v1/tasks", {
              method: "POST",
              body: {
                title: `${a.termEnd ? "Renewal review" : "Review"}: ${a.productName} (${a.number})`,
                ...(a.termEnd ? { dueDate: a.termEnd } : {}),
                link: { kind: "asset", id: a.id },
              },
            });
            ok++;
          } catch {
            /* counted below */
          }
        }
        return `${ok} task${ok === 1 ? "" : "s"} created${ok < list.length ? `, ${list.length - ok} could not be created (task limit?)` : ""}. See Tasks.`;
      },
    },
    {
      id: "remove-amendment",
      label: "Remove via amendment",
      eligible: active,
      confirm: (n) =>
        `Start a line-item amendment per contract that removes ${n} asset${n === 1 ? "" : "s"}? Nothing changes until each amendment is signed.`,
      run: async (list) => {
        const byContract = new Map<string, Asset[]>();
        for (const a of list)
          byContract.set(a.contractId, [...(byContract.get(a.contractId) ?? []), a]);
        let started = 0;
        let queued = 0;
        let skipped = 0;
        for (const [contractId, group] of byContract) {
          const take = group.slice(0, MAX_OPS);
          skipped += group.length - take.length;
          try {
            const amd = await apiFetch<Amendment>(`/api/v1/contracts/${contractId}/amendments`, {
              method: "POST",
              body: { mode: "lines" },
            });
            await apiFetch(`/api/v1/amendments/${amd.id}`, {
              method: "PATCH",
              body: { ops: take.map((a) => ({ op: "remove", assetId: a.id })) },
            });
            started++;
            queued += take.length;
          } catch {
            skipped += take.length;
          }
        }
        await load();
        return `${started} amendment${started === 1 ? "" : "s"} started with ${queued} removal${queued === 1 ? "" : "s"}${skipped ? `; ${skipped} skipped (an amendment is already open, or more than ${MAX_OPS} on one contract)` : ""}. See Amendments.`;
      },
    },
  ];
  const columns: Column<Asset>[] = [
    {
      id: "number",
      header: "Asset",
      sort: (a) => a.number,
      cell: (a) => (
        <Link href={`/quote-to-cash/assets/${a.id}`} className="text-link underline">
          {a.number}
        </Link>
      ),
    },
    { id: "product", header: "Product", sort: (a) => a.productName, cell: (a) => a.productName },
    {
      id: "account",
      header: "Account",
      optional: true,
      sort: (a) => names[a.accountId] ?? "",
      cell: (a) => names[a.accountId] ?? "",
    },
    { id: "qty", header: "Qty", align: "right", sort: (a) => a.qty, cell: (a) => a.qty },
    {
      id: "term",
      header: "Term",
      sort: (a) => a.termEnd ?? "",
      text: (a) => (a.termEnd ? `${a.termStart} to ${a.termEnd}` : "One-time"),
      cell: (a) => (a.termEnd ? `${a.termStart} to ${a.termEnd}` : "One-time"),
    },
    {
      id: "net",
      header: "Net price",
      align: "right",
      sort: (a) => toUsdMinor(a.netPriceMinor, a.currency),
      text: (a) => formatMoney(a.netPriceMinor, a.currency),
      cell: (a) => formatMoney(a.netPriceMinor, a.currency),
    },
    {
      id: "status",
      header: "Status",
      sort: (a) => a.status,
      cell: (a) => <StatusChip status={a.status === "active" ? "Active" : "Removed"} />,
    },
  ];

  return (
    <>
      <Breadcrumbs items={[{ label: "Quote-to-Cash" }, { label: "Assets" }]} />
      <h1 className="text-2xl font-semibold tracking-tight">Assets</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        What has been sold. Assets are created when a contract is signed and change through
        amendments.
      </p>
      <ListStatus
        loading={rows === null}
        error={error}
        noun="assets"
        onRetry={() => {
          setError(null);
          void load();
        }}
      />
      {rows && rows.length === 0 ? (
        <p className="mt-4 text-muted-foreground">No assets yet. Sign a contract to create them.</p>
      ) : null}
      {rows && rows.length > 0 ? (
        <DataList
          storageKey="assets"
          rows={rows}
          columns={columns}
          rowKey={(a) => a.id}
          caption="Assets in this demo session"
          testId="assets-table"
          exportName="assets"
          bulk={bulk}
          defaultSort={{ id: "number", dir: "asc" }}
          filter={{
            label: "Filter by status",
            get: (a) => a.status,
            options: [
              { value: "active", label: "Active" },
              { value: "removed", label: "Removed" },
            ],
          }}
        />
      ) : null}
    </>
  );
}
