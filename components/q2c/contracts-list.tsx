"use client";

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
import { apiFetch } from "@/lib/api/client";
import { STATUS_LABEL } from "@/lib/contracts/state";
import type { Contract } from "@/lib/contracts/types";
import { formatWhen } from "./contract/bubbles";
import { ListStatus } from "@/components/q2c/list-status";

type Row = Omit<Contract, "doc">;

export function ContractsList() {
  const { can, access } = useAccess();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const names = useAccountNames();
  const load = () =>
    apiFetch<{ data: Row[] }>("/api/v1/contracts")
      .then((r) => setRows(r.data))
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load contracts"));
  useEffect(() => {
    void load();
  }, []);

  const bulk: BulkAction<Row>[] = [
    {
      id: "delete",
      label: "Delete unsigned",
      eligible: (c) => c.kind === "master" && ["draft", "in_review", "approved"].includes(c.status),
      confirm: (n) => `Move ${n} unsigned contract${n === 1 ? "" : "s"} to the recycle bin?`,
      run: async (list) => {
        const msg = await deleteMany(
          "contract",
          list.map((c) => ({ id: c.id, label: c.number })),
        );
        await load();
        return msg;
      },
    },
  ];

  const columns: Column<Row>[] = [
    {
      id: "number",
      header: "Contract",
      sort: (c) => c.number,
      cell: (c) => (
        <Link href={`/quote-to-cash/contracts/${c.id}`} className="text-link underline">
          {c.number}
        </Link>
      ),
    },
    {
      id: "account",
      header: "Account",
      sort: (c) => names[c.accountId] ?? "",
      cell: (c) => names[c.accountId] ?? "",
    },
    {
      id: "status",
      header: "Status",
      sort: (c) => STATUS_LABEL[c.status],
      cell: (c) => <StatusChip status={STATUS_LABEL[c.status]} />,
    },
    {
      id: "kind",
      header: "Type",
      optional: true,
      sort: (c) => c.kind,
      cell: (c) => (c.kind === "amendment" ? "Amendment" : "Master agreement"),
    },
    {
      id: "version",
      header: "Version",
      align: "right",
      sort: (c) => c.version,
      text: (c) => `v${c.version}`,
      cell: (c) => `v${c.version}`,
    },
    {
      id: "updated",
      header: "Updated",
      sort: (c) => c.updatedAt,
      text: (c) => c.updatedAt,
      cell: (c) => formatWhen(c.updatedAt),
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
      <Breadcrumbs items={[{ label: "Quote-to-Cash" }, { label: "Contracts" }]} />
      <h1 className="text-2xl font-semibold tracking-tight">Contracts</h1>
      <ListStatus
        loading={rows === null}
        error={error}
        noun="contracts"
        onRetry={() => {
          setError(null);
          void load();
        }}
      />
      {rows && rows.length === 0 ? (
        <p className="mt-4 text-muted-foreground">
          No contracts yet. Open an{" "}
          <Link href="/quote-to-cash/orders" className="text-link underline">
            order
          </Link>{" "}
          with at least one line and choose &ldquo;Generate contract&rdquo;.
        </p>
      ) : null}
      {rows && rows.length === 0 ? (
        <div className="mt-3">
          <LoadExamples lead="Or start from examples." />
        </div>
      ) : null}
      {rows && rows.length > 0 ? (
        <DataList
          storageKey="contracts"
          rows={rows}
          columns={columns}
          rowKey={(c) => c.id}
          caption="Contracts in this demo session"
          exportName="contracts"
          scope={{ label: "My contracts", mine: (r) => r.ownerId === access?.user }}
          bulk={can("contract:delete") ? bulk : undefined}
          defaultSort={{ id: "updated", dir: "desc" }}
          filter={{
            label: "Filter by status",
            get: (c) => c.status,
            options: (["draft", "in_review", "approved", "signed", "active"] as const).map((s) => ({
              value: s,
              label: STATUS_LABEL[s],
            })),
          }}
        />
      ) : null}
    </>
  );
}
