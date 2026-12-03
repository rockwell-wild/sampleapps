"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { DataList, type Column } from "@/components/q2c/data-list";
import { useAccountNames } from "@/components/q2c/use-account-names";
import { apiFetch } from "@/lib/api/client";
import { formatMoney, toUsdMinor } from "@/lib/money";
import type { Order } from "@/lib/orders/types";

export const orderTotal = (o: Order) => o.lines.reduce((a, l) => a + l.pricing.netTotalMinor, 0);

export function OrdersView() {
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const names = useAccountNames();
  useEffect(() => {
    apiFetch<{ data: Order[] }>("/api/v1/orders")
      .then((r) => setOrders(r.data))
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load orders"));
  }, []);

  const columns: Column<Order>[] = [
    {
      id: "number",
      header: "Order",
      sort: (o) => o.number,
      cell: (o) => (
        <Link href={`/quote-to-cash/orders/${o.id}`} className="text-link underline">
          {o.number}
        </Link>
      ),
    },
    {
      id: "account",
      header: "Account",
      sort: (o) => names[o.accountId] ?? "",
      cell: (o) => names[o.accountId] ?? "",
    },
    {
      id: "status",
      header: "Status",
      sort: (o) => o.status,
      cell: (o) => <span className="capitalize">{o.status}</span>,
    },
    {
      id: "lines",
      header: "Lines",
      align: "right",
      sort: (o) => o.lines.length,
      cell: (o) => o.lines.length,
    },
    {
      id: "total",
      header: "Net total",
      align: "right",
      sort: (o) => toUsdMinor(orderTotal(o), o.currency),
      text: (o) => formatMoney(orderTotal(o), o.currency),
      cell: (o) => formatMoney(orderTotal(o), o.currency),
    },
    {
      id: "created",
      header: "Created",
      optional: true,
      sort: (o) => o.createdAt,
      cell: (o) => o.createdAt.slice(0, 10),
    },
  ];

  return (
    <>
      <Breadcrumbs items={[{ label: "Quote-to-Cash" }, { label: "Orders" }]} />
      <h1 className="text-2xl font-semibold">Orders</h1>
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
        <DataList
          storageKey="orders"
          rows={orders}
          columns={columns}
          rowKey={(o) => o.id}
          caption="Orders in this demo session"
          testId="orders-table"
          exportName="orders"
          defaultSort={{ id: "number", dir: "asc" }}
          filter={{
            label: "Filter by status",
            get: (o) => o.status,
            options: [
              { value: "draft", label: "Draft" },
              { value: "active", label: "Active" },
            ],
          }}
        />
      ) : null}
    </>
  );
}
