"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { Badge } from "@/components/ui/badge";
import { apiFetch } from "@/lib/api/client";
import type { Amendment } from "@/lib/amendments/types";
import { formatMoney } from "@/lib/money";

export function AmendmentsList() {
  const [rows, setRows] = useState<Amendment[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    apiFetch<{ data: Amendment[] }>("/api/v1/amendments")
      .then((r) => setRows(r.data))
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load amendments"));
  }, []);
  return (
    <>
      <Breadcrumbs items={[{ label: "Quote-to-Cash" }, { label: "Amendments" }]} />
      <h1 className="text-2xl font-bold">Amendments</h1>
      {error ? (
        <p role="alert" className="mt-4 text-danger">
          {error}
        </p>
      ) : null}
      {rows && rows.length === 0 ? (
        <p className="mt-4 text-muted-foreground">
          No amendments yet. Open an active contract and choose Amend.
        </p>
      ) : null}
      {rows && rows.length > 0 ? (
        <div className="mt-6 overflow-x-auto">
          <table className="w-full min-w-[34rem] border-collapse text-sm">
            <caption className="sr-only">Amendments in this demo session</caption>
            <thead>
              <tr className="border-b border-border text-left">
                <th scope="col" className="py-2 pr-3 font-semibold">
                  Amendment
                </th>
                <th scope="col" className="py-2 pr-3 font-semibold">
                  Type
                </th>
                <th scope="col" className="py-2 pr-3 font-semibold">
                  Effective
                </th>
                <th scope="col" className="py-2 pr-3 text-right font-semibold">
                  Net change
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
                    <Link
                      href={`/quote-to-cash/amendments/${a.id}`}
                      className="text-link underline"
                    >
                      {a.number}
                    </Link>
                  </th>
                  <td className="py-2 pr-3">
                    {a.mode === "terms" ? "Contract terms" : "Line items"}
                  </td>
                  <td className="py-2 pr-3">{a.effectiveDate}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    {a.delta ? formatMoney(a.delta.totalMinor, a.delta.currency) : "n/a"}
                  </td>
                  <td className="py-2">
                    <Badge>{a.status === "active" ? "Applied" : "Draft"}</Badge>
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
