"use client";

import type { OrderSummary } from "@/lib/orders/summary";
import { LoadExamples } from "@/components/q2c/load-examples";
import { userName } from "@/lib/access/model";
import { useAccess } from "@/components/q2c/access/use-access";
import { StatusChip } from "@/components/ui/status-chip";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { deleteMany } from "@/components/q2c/bulk-delete";
import { DataList, type BulkAction, type Column } from "@/components/q2c/data-list";
import { useAccountNames } from "@/components/q2c/use-account-names";
import { apiFetchAll } from "@/lib/api/client";
import { formatMoney, toUsdMinor } from "@/lib/money";
import type { Order } from "@/lib/orders/types";
import { ListStatus } from "@/components/q2c/list-status";
import { Button } from "@/components/ui/button";
import { useChatUi } from "@/lib/chat/ui-store";
import { FileText } from "lucide-react";

export function OrdersView() {
  const { can, access } = useAccess();
  const [orders, setOrders] = useState<OrderSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const names = useAccountNames();
  const load = () =>
    apiFetchAll<OrderSummary>("/api/v1/orders")
      .then((r) => setOrders(r.data))
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load orders"));
  useEffect(() => {
    void load();
  }, []);

  const bulk: BulkAction<OrderSummary>[] = [
    {
      id: "delete",
      label: "Delete drafts",
      eligible: (o) => o.status === "draft" && !o.contractId,
      confirm: (n) => `Move ${n} draft order${n === 1 ? "" : "s"} to the recycle bin?`,
      run: async (rows) => {
        const msg = await deleteMany(
          "order",
          rows.map((o) => ({ id: o.id, label: o.number })),
        );
        await load();
        return msg;
      },
    },
  ];

  const byCurrency = new Map<string, { count: number; net: number }>();
  for (const o of orders ?? []) {
    const e = byCurrency.get(o.currency) ?? { count: 0, net: 0 };
    byCurrency.set(o.currency, { count: e.count + 1, net: e.net + o.netMinor });
  }
  const usdEquivalent = (orders ?? []).reduce((a, o) => a + toUsdMinor(o.netMinor, o.currency), 0);

  const columns: Column<OrderSummary>[] = [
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
      cell: (o) => <StatusChip status={o.status === "draft" ? "Draft" : "Active"} />,
    },
    {
      id: "lines",
      header: "Lines",
      align: "right",
      sort: (o) => o.lineCount,
      cell: (o) => o.lineCount,
    },
    {
      id: "total",
      header: "Net total",
      align: "right",
      sort: (o) => toUsdMinor(o.netMinor, o.currency),
      text: (o) => formatMoney(o.netMinor, o.currency),
      cell: (o) => formatMoney(o.netMinor, o.currency),
    },
    {
      id: "currency",
      header: "Currency",
      optional: true,
      // USD first, then the example currencies; by order number within each.
      sort: (o) => `${o.currency === "USD" ? 0 : 1}${o.currency}${o.number}`,
      cell: (o) => o.currency,
    },
    {
      id: "created",
      header: "Created",
      optional: true,
      sort: (o) => o.createdAt,
      cell: (o) => o.createdAt.slice(0, 10),
    },
    {
      id: "owner",
      header: "Owner",
      sort: (r) => userName(r.ownerId),
      cell: (r) => userName(r.ownerId),
    },
  ];

  return (
    <>
      <Breadcrumbs items={[{ label: "Quote-to-Cash" }, { label: "Orders" }]} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Orders</h1>
        <Button
          size="sm"
          variant="outline"
          onClick={() => useChatUi.getState().openPaste()}
          data-testid="orders-paste"
        >
          <FileText aria-hidden className="size-4" /> Quote from email or RFP
        </Button>
      </div>
      <ListStatus
        loading={orders === null}
        error={error}
        noun="orders"
        onRetry={() => {
          setError(null);
          void load();
        }}
      />
      {orders && orders.length === 0 ? (
        <p className="mt-4 text-muted-foreground">
          No orders yet. Create one from the{" "}
          <Link href="/quote-to-cash/accounts" className="text-link underline">
            Accounts page
          </Link>{" "}
          or add a product from the{" "}
          <Link href="/quote-to-cash/catalog" className="text-link underline">
            Catalog
          </Link>
          .
        </p>
      ) : null}
      {orders && orders.length === 0 ? (
        <div className="mt-3">
          <LoadExamples lead="Or start from examples." />
        </div>
      ) : null}
      {orders && byCurrency.size > 1 ? (
        <dl
          className="mt-4 flex flex-wrap gap-3"
          data-testid="currency-rollup"
          aria-label="Totals by currency"
        >
          {[...byCurrency].map(([cur, v]) => (
            <div key={cur} className="rounded-2xl bg-muted px-4 py-3">
              <dt className="text-xs text-muted-foreground">
                {cur}, {v.count} {v.count === 1 ? "order" : "orders"}
              </dt>
              <dd className="font-semibold tabular-nums">
                {formatMoney(v.net, cur as Order["currency"])}
              </dd>
            </div>
          ))}
          <div className="rounded-2xl border border-border px-4 py-3">
            <dt className="text-xs text-muted-foreground">All orders in USD at fixed demo rates</dt>
            <dd className="font-semibold tabular-nums">{formatMoney(usdEquivalent, "USD")}</dd>
          </div>
        </dl>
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
          scope={{ label: "My orders", mine: (r) => r.ownerId === access?.user }}
          bulk={can("order:delete") ? bulk : undefined}
          defaultSort={{ id: "currency", dir: "asc" }}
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
