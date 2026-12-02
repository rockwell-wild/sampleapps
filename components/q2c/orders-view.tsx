"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { apiFetch } from "@/lib/api/client";
import { formatMoney } from "@/lib/money";
import type { Order } from "@/lib/orders/types";

export const orderTotal = (o: Order) => o.lines.reduce((a, l) => a + l.pricing.netTotalMinor, 0);

export function OrdersView() {
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    apiFetch<{ data: Order[] }>("/api/v1/orders")
      .then((r) => setOrders(r.data))
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load orders"));
  }, []);

  return (
    <>
      <Breadcrumbs items={[{ label: "Quote-to-Cash" }, { label: "Orders" }]} />
      <h1 className="text-2xl font-bold">Orders</h1>
      {error ? (
        <p role="alert" className="mt-4 text-danger">
          {error}
        </p>
      ) : null}
      {orders && orders.length === 0 ? (
        <p className="mt-4 text-muted-foreground">
          No orders yet. Create one from the{" "}
          <Link href="/quote-to-cash/account" className="text-link underline">
            Account page
          </Link>{" "}
          or add a product from the{" "}
          <Link href="/quote-to-cash/catalog" className="text-link underline">
            Catalog
          </Link>
          .
        </p>
      ) : null}
      {orders && orders.length > 0 ? (
        <div className="mt-6 overflow-x-auto">
          <table
            className="w-full min-w-[32rem] border-collapse text-sm"
            data-testid="orders-table"
          >
            <caption className="sr-only">Orders in this demo session</caption>
            <thead>
              <tr className="border-b border-border text-left">
                <th scope="col" className="py-2 pr-3 font-semibold">
                  Order
                </th>
                <th scope="col" className="py-2 pr-3 font-semibold">
                  Status
                </th>
                <th scope="col" className="py-2 pr-3 text-right font-semibold">
                  Lines
                </th>
                <th scope="col" className="py-2 text-right font-semibold">
                  Net total
                </th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id} className="border-b border-border">
                  <th scope="row" className="py-2 pr-3 text-left font-medium">
                    <Link href={`/quote-to-cash/orders/${o.id}`} className="text-link underline">
                      {o.number}
                    </Link>
                  </th>
                  <td className="py-2 pr-3 capitalize">{o.status}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{o.lines.length}</td>
                  <td className="py-2 text-right tabular-nums">
                    {formatMoney(orderTotal(o), o.currency)}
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
