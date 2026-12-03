"use client";

import { StatusChip } from "@/components/ui/status-chip";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { DataList, type Column } from "@/components/q2c/data-list";
import { useAccountNames } from "@/components/q2c/use-account-names";
import { apiFetch } from "@/lib/api/client";
import type { Asset } from "@/lib/assets/types";
import { formatMoney, toUsdMinor } from "@/lib/money";

export function AssetsList() {
  const [rows, setRows] = useState<Asset[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const names = useAccountNames();
  useEffect(() => {
    apiFetch<{ data: Asset[] }>("/api/v1/assets")
      .then((r) => setRows(r.data))
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load assets"));
  }, []);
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
      <h1 className="text-2xl font-bold">Assets</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        What has been sold. Assets are created when a contract is signed and change through
        amendments.
      </p>
      {error ? (
        <p role="alert" className="mt-4 text-danger">
          {error}
        </p>
      ) : null}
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
          bulk={[]}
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
