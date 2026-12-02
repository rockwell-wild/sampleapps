"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { Badge } from "@/components/ui/badge";
import { apiFetch } from "@/lib/api/client";
import { STATUS_LABEL } from "@/lib/contracts/state";
import type { Contract } from "@/lib/contracts/types";
import { formatWhen } from "./contract/bubbles";

type Row = Omit<Contract, "doc">;

export function ContractsList() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    apiFetch<{ data: Row[] }>("/api/v1/contracts")
      .then((r) => setRows(r.data))
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load contracts"));
  }, []);
  return (
    <>
      <Breadcrumbs items={[{ label: "Quote-to-Cash" }, { label: "Contracts" }]} />
      <h1 className="text-2xl font-bold">Contracts</h1>
      {error ? (
        <p role="alert" className="mt-4 text-danger">
          {error}
        </p>
      ) : null}
      {rows && rows.length === 0 ? (
        <p className="mt-4 text-muted-foreground">
          No contracts yet. Open an{" "}
          <Link href="/quote-to-cash/orders" className="text-link underline">
            order
          </Link>{" "}
          with at least one line and choose &ldquo;Generate contract&rdquo;.
        </p>
      ) : null}
      {rows && rows.length > 0 ? (
        <div className="mt-6 overflow-x-auto">
          <table className="w-full min-w-[32rem] border-collapse text-sm">
            <caption className="sr-only">Contracts in this demo session</caption>
            <thead>
              <tr className="border-b border-border text-left">
                <th scope="col" className="py-2 pr-3 font-semibold">
                  Contract
                </th>
                <th scope="col" className="py-2 pr-3 font-semibold">
                  Status
                </th>
                <th scope="col" className="py-2 pr-3 text-right font-semibold">
                  Version
                </th>
                <th scope="col" className="py-2 font-semibold">
                  Updated
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id} className="border-b border-border">
                  <th scope="row" className="py-2 pr-3 text-left font-medium">
                    <Link href={`/quote-to-cash/contracts/${c.id}`} className="text-link underline">
                      {c.number}
                    </Link>
                  </th>
                  <td className="py-2 pr-3">
                    <Badge>{STATUS_LABEL[c.status]}</Badge>
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">v{c.version}</td>
                  <td className="py-2">{formatWhen(c.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </>
  );
}
