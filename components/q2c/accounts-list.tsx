"use client";

import { userName } from "@/lib/access/model";
import { useAccess } from "@/components/q2c/access/use-access";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { deleteMany } from "@/components/q2c/bulk-delete";
import { DataList, type BulkAction, type Column } from "@/components/q2c/data-list";
import { currencyFirstKey } from "@/lib/accounts/order";
import { Button } from "@/components/ui/button";
import type { Account } from "@/lib/accounts/schema";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import type { Contract } from "@/lib/contracts/types";
import { formatMoney, toUsdMinor } from "@/lib/money";
import type { Order } from "@/lib/orders/types";
import { setStoredAccountId } from "@/lib/q2c/current-account";

interface Row extends Account {
  orders: number;
  contracts: number;
  wonUsd: number;
}

const orderNet = (o: Order) => o.lines.reduce((a, l) => a + l.pricing.netTotalMinor, 0);

/** Every account in the session, with how much has been sold to each. Opening one shows its record. */
export function AccountsList() {
  const router = useRouter();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      Promise.all([
        apiFetch<{ data: Account[] }>("/api/v1/accounts"),
        apiFetch<{ data: Order[] }>("/api/v1/orders"),
        apiFetch<{ data: Contract[] }>("/api/v1/contracts"),
      ])
        .then(([a, o, c]) =>
          setRows(
            a.data.map((acc) => {
              const mine = o.data.filter((x) => x.accountId === acc.id);
              return {
                ...acc,
                orders: mine.length,
                contracts: c.data.filter((x) => x.accountId === acc.id && x.kind === "master")
                  .length,
                wonUsd: mine
                  .filter((x) => x.contractId)
                  .reduce((s, x) => s + toUsdMinor(orderNet(x), x.currency), 0),
              };
            }),
          ),
        )
        .catch((e) => setError(e instanceof Error ? e.message : "Failed to load accounts")),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const a = await apiFetch<Account>("/api/v1/accounts", { method: "POST", body: {} });
      setStoredAccountId(a.id);
      router.push(`/quote-to-cash/accounts/${a.id}`);
    } catch (e) {
      setError(
        e instanceof ApiClientError && e.status === 409
          ? "You have reached the limit of 20 accounts in this demo."
          : "Could not create an account.",
      );
      setBusy(false);
    }
  }

  const { can, why, access } = useAccess();
  const bulk: BulkAction<Row>[] = [
    {
      id: "delete",
      label: "Delete",
      confirm: (n) =>
        `Move ${n} account${n === 1 ? "" : "s"} and their orders to the recycle bin? Signed records stay.`,
      run: async (list) => {
        const msg = await deleteMany(
          "account",
          list.map((a) => ({ id: a.id, label: a.name })),
        );
        await load();
        return msg;
      },
    },
  ];

  const columns: Column<Row>[] = [
    {
      id: "name",
      header: "Account",
      sort: (a) => a.name.toLowerCase(),
      text: (a) => a.name,
      cell: (a) => (
        <Link
          href={`/quote-to-cash/accounts/${a.id}`}
          onClick={() => setStoredAccountId(a.id)}
          className="text-link underline"
        >
          {a.name}
        </Link>
      ),
    },
    { id: "industry", header: "Industry", sort: (a) => a.industry, cell: (a) => a.industry },
    {
      id: "type",
      header: "Customer",
      sort: (a) => a.customerType,
      text: (a) => (a.customerType === "new" ? "New" : "Existing"),
      cell: (a) => (a.customerType === "new" ? "New" : "Existing"),
    },
    {
      id: "currency",
      header: "Currency",
      sort: currencyFirstKey,
      text: (a) => a.currency,
      cell: (a) => a.currency,
    },
    {
      id: "orders",
      header: "Orders",
      align: "right",
      sort: (a) => a.orders,
      cell: (a) => a.orders,
    },
    {
      id: "contracts",
      header: "Contracts",
      align: "right",
      sort: (a) => a.contracts,
      cell: (a) => a.contracts,
    },
    {
      id: "won",
      header: "Closed won (USD)",
      align: "right",
      sort: (a) => a.wonUsd,
      text: (a) => a.wonUsd / 100,
      cell: (a) => (a.wonUsd ? formatMoney(a.wonUsd, "USD") : "None yet"),
    },
    {
      id: "terms",
      header: "Payment terms",
      optional: true,
      sort: (a) => a.paymentTerms,
      cell: (a) => a.paymentTerms,
    },
    {
      id: "country",
      header: "Country",
      optional: true,
      sort: (a) => a.address.country,
      cell: (a) => a.address.country,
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
      <Breadcrumbs items={[{ label: "Quote-to-Cash" }, { label: "Accounts" }]} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Accounts</h1>
          <p className="text-sm text-muted-foreground">
            Fictional customers. Open one to see its record, orders and history.
          </p>
        </div>
        <Button
          onClick={() => void create()}
          disabled={busy || !can("account:create")}
          title={why("account:create")}
        >
          <Plus aria-hidden className="size-4" /> New account
        </Button>
      </div>
      {error ? (
        <p role="alert" className="mt-3 text-danger">
          {error}
        </p>
      ) : null}
      {!rows && !error ? (
        <p role="status" className="mt-4 text-muted-foreground">
          Loading accounts…
        </p>
      ) : null}
      {rows && rows.length === 0 ? (
        <p className="mt-4 text-muted-foreground" data-testid="accounts-empty">
          No accounts yet. Choose New account to create one, or load example data in{" "}
          <Link href="/quote-to-cash/settings" className="text-link underline">
            Settings
          </Link>
          .
        </p>
      ) : null}
      {rows && rows.length > 0 ? (
        <DataList
          storageKey="accounts"
          rows={rows}
          columns={columns}
          rowKey={(a) => a.id}
          caption="Accounts in this demo session"
          testId="accounts-table"
          exportName="accounts"
          scope={{ label: "My accounts", mine: (r) => r.ownerId === access?.user }}
          bulk={can("account:delete") ? bulk : undefined}
          defaultSort={{ id: "currency", dir: "asc" }}
          filter={{
            label: "Filter by customer type",
            get: (a) => a.customerType,
            options: [
              { value: "new", label: "New" },
              { value: "existing", label: "Existing" },
            ],
          }}
        />
      ) : null}
    </>
  );
}
