"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { Badge } from "@/components/ui/badge";
import { apiFetch } from "@/lib/api/client";
import type { Asset } from "@/lib/assets/types";
import { formatMoney } from "@/lib/money";

export function AssetsList() {
  const [rows, setRows] = useState<Asset[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    apiFetch<{ data: Asset[] }>("/api/v1/assets")
      .then((r) => setRows(r.data))
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load assets"));
  }, []);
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
        <div className="mt-6 overflow-x-auto">
          <table
            className="w-full min-w-[44rem] border-collapse text-sm"
            data-testid="assets-table"
          >
            <caption className="sr-only">Assets in this demo session</caption>
            <thead>
              <tr className="border-b border-border text-left">
                <th scope="col" className="py-2 pr-3 font-semibold">
                  Asset
                </th>
                <th scope="col" className="py-2 pr-3 font-semibold">
                  Product
                </th>
                <th scope="col" className="py-2 pr-3 text-right font-semibold">
                  Qty
                </th>
                <th scope="col" className="py-2 pr-3 font-semibold">
                  Term
                </th>
                <th scope="col" className="py-2 pr-3 text-right font-semibold">
                  Net price
                </th>
                <th scope="col" className="py-2 font-semibold">
                  Status
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id} className="border-b border-border">
                  <th scope="row" className="py-2 pr-3 text-left font-medium">
                    <Link href={`/quote-to-cash/assets/${a.id}`} className="text-link underline">
                      {a.number}
                    </Link>
                  </th>
                  <td className="py-2 pr-3">{a.productName}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{a.qty}</td>
                  <td className="py-2 pr-3">
                    {a.termEnd ? `${a.termStart} to ${a.termEnd}` : "One-time"}
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    {formatMoney(a.netPriceMinor, a.currency)}
                  </td>
                  <td className="py-2">
                    <Badge className="capitalize">{a.status}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </>
  );
}
