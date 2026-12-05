"use client";

import { useCallback, useEffect, useState } from "react";
import { RotateCcw, Trash2 } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { DataList, type BulkAction, type Column } from "@/components/q2c/data-list";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { apiFetch } from "@/lib/api/client";
import type { BinItem } from "@/lib/data/bin-types";
import { useToasts } from "@/lib/q2c/toasts";
import { formatWhen } from "./contract/bubbles";
import { ListStatus } from "@/components/q2c/list-status";

const KIND_LABEL = { account: "Account", order: "Order", contract: "Contract" } as const;

export function BinView() {
  const [items, setItems] = useState<BinItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ item: BinItem } | "empty" | null>(null);
  const [busy, setBusy] = useState(false);
  const push = useToasts((s) => s.push);

  const fetchBin = useCallback(
    () =>
      apiFetch<{ data: BinItem[] }>("/api/v1/bin")
        .then((r) => {
          setItems(r.data);
          setError(null);
        })
        .catch((e) => setError(e instanceof Error ? e.message : "Failed to load the recycle bin")),
    [],
  );
  useEffect(() => {
    void fetchBin();
  }, [fetchBin]);
  const load = fetchBin;

  async function restore(i: BinItem) {
    try {
      await apiFetch(`/api/v1/bin/${i.kind}/${i.id}/restore`, { method: "POST" });
      push({ message: `${i.label} restored.` });
    } catch (e) {
      push({ message: e instanceof Error ? e.message : "Could not restore." });
    }
    await load();
  }

  async function purge() {
    if (!confirm) return;
    setBusy(true);
    try {
      if (confirm === "empty") await apiFetch("/api/v1/bin", { method: "DELETE" });
      else
        await apiFetch(`/api/v1/bin/${confirm.item.kind}/${confirm.item.id}`, { method: "DELETE" });
      push({
        message:
          confirm === "empty" ? "Recycle bin emptied." : `${confirm.item.label} deleted for good.`,
      });
      setConfirm(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete.");
    } finally {
      setBusy(false);
    }
  }

  async function each(list: BinItem[], fn: (i: BinItem) => Promise<unknown>) {
    let ok = 0;
    for (const i of list) {
      try {
        await fn(i);
        ok++;
      } catch {
        /* counted by the caller */
      }
    }
    await load();
    return ok;
  }
  const bulk: BulkAction<BinItem>[] = [
    {
      id: "restore",
      label: "Restore",
      run: async (list) => {
        const ok = await each(list, (i) =>
          apiFetch(`/api/v1/bin/${i.kind}/${i.id}/restore`, { method: "POST" }),
        );
        const msg = `${ok} restored${ok < list.length ? `, ${list.length - ok} could not be restored` : ""}.`;
        push({ message: msg }); // the list may now be empty, which removes its own result line
        return msg;
      },
    },
    {
      id: "purge",
      label: "Delete forever",
      confirm: (n) =>
        `Permanently delete ${n} item${n === 1 ? "" : "s"}, along with anything deleted together with them? This cannot be undone.`,
      run: async (list) => {
        const ok = await each(list, (i) =>
          apiFetch(`/api/v1/bin/${i.kind}/${i.id}`, { method: "DELETE" }),
        );
        const msg = `${ok} deleted for good${ok < list.length ? `, ${list.length - ok} could not be deleted` : ""}.`;
        push({ message: msg });
        return msg;
      },
    },
  ];

  const columns: Column<BinItem>[] = [
    { id: "label", header: "Item", sort: (i) => i.label, cell: (i) => i.label },
    {
      id: "kind",
      header: "Type",
      sort: (i) => KIND_LABEL[i.kind],
      cell: (i) => KIND_LABEL[i.kind],
    },
    { id: "detail", header: "Details", sort: (i) => i.detail, cell: (i) => i.detail },
    {
      id: "via",
      header: "Removed with",
      sort: (i) => i.via?.label ?? "",
      cell: (i) => (i.via ? `${KIND_LABEL[i.via.kind]} ${i.via.label}` : ""),
    },
    {
      id: "deleted",
      header: "Deleted",
      sort: (i) => i.deletedAt,
      text: (i) => i.deletedAt,
      cell: (i) => formatWhen(i.deletedAt),
    },
    {
      id: "actions",
      header: "Actions",
      cell: (i) => (
        <span className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => void restore(i)}>
            <RotateCcw aria-hidden className="size-4" /> Restore
            <span className="sr-only"> {i.label}</span>
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setConfirm({ item: i })}>
            <Trash2 aria-hidden className="size-4" /> Delete forever
            <span className="sr-only"> {i.label}</span>
          </Button>
        </span>
      ),
    },
  ];

  return (
    <>
      <Breadcrumbs items={[{ label: "Quote-to-Cash" }, { label: "Recycle bin" }]} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Recycle bin</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Deleted accounts, orders and contracts. Restore them, or delete them for good. Signed
            records cannot be deleted. The bin is cleared when this demo session ends.
          </p>
        </div>
        {items && items.length > 0 ? (
          <Button variant="outline" onClick={() => setConfirm("empty")}>
            <Trash2 aria-hidden className="size-4" /> Empty recycle bin
          </Button>
        ) : null}
      </div>
      <ListStatus
        loading={items === null}
        error={error}
        noun="the recycle bin"
        onRetry={() => {
          setError(null);
          void load();
        }}
      />
      {items && items.length === 0 ? (
        <p className="mt-6 text-muted-foreground" data-testid="bin-empty">
          The recycle bin is empty. Deleted records appear here so you can get them back.
        </p>
      ) : null}
      {items && items.length > 0 ? (
        <DataList
          storageKey="bin"
          rows={items}
          columns={columns}
          rowKey={(i) => `${i.kind}:${i.id}`}
          caption="Items in the recycle bin"
          testId="bin-table"
          exportName="recycle-bin"
          bulk={bulk}
          defaultSort={{ id: "deleted", dir: "desc" }}
          filter={{
            label: "Filter by type",
            get: (i) => i.kind,
            options: [
              { value: "account", label: "Accounts" },
              { value: "order", label: "Orders" },
              { value: "contract", label: "Contracts" },
            ],
          }}
        />
      ) : null}
      <Dialog
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title={
          confirm === "empty"
            ? "Empty the recycle bin?"
            : `Delete ${confirm?.item.label ?? ""} for good?`
        }
      >
        <p className="text-sm">
          {confirm === "empty"
            ? "Everything in the bin is removed permanently."
            : "It is removed permanently, along with anything that was deleted together with it."}{" "}
          This cannot be undone.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setConfirm(null)}>
            Cancel
          </Button>
          <Button onClick={purge} disabled={busy}>
            {busy ? "Deleting…" : "Delete forever"}
          </Button>
        </div>
      </Dialog>
    </>
  );
}
