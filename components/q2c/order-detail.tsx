"use client";

import { StatusChip } from "@/components/ui/status-chip";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { FileText, Plus, SlidersHorizontal, Table2, Trash2 } from "lucide-react";
import { KeyFigures, RecordHeader, RecordLayout } from "@/components/q2c/record-layout";
import { HistoryPanel } from "@/components/q2c/history-panel";
import { ApprovalCard } from "@/components/q2c/approval-card";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { orderTotal } from "@/components/q2c/orders-view";
import { ActivityPanel } from "@/components/q2c/activity-panel";
import { RelatedRecords } from "@/components/q2c/related-records";
import dynamic from "next/dynamic";
import { ScheduleTable, TraceTable } from "@/components/q2c/trace-table";
import { LinePricingDialog } from "@/components/q2c/line-pricing-dialog";
import { DeleteRecord } from "@/components/q2c/delete-record";
import { Badge } from "@/components/ui/badge";
import { TermsPicker } from "@/components/q2c/contract/terms-picker";
import { Button } from "@/components/ui/button";
import type { Account } from "@/lib/accounts/schema";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import type { Contract } from "@/lib/contracts/types";
import { FileSignature } from "lucide-react";
import { canGenerateContract } from "@/lib/orders/approval";
import { formatBps, formatMoney } from "@/lib/money";
import type { Order } from "@/lib/orders/types";
import { useQtcUi } from "@/lib/q2c/store";

const termsLabel = (o: Order) => {
  const t = [...new Set(o.lines.map((l) => l.termMonths))];
  if (t.length === 0) return "None";
  return t.length === 1 ? (t[0] ? `${t[0]} months` : "One-time") : "Mixed";
};

const WaterfallChart = dynamic(
  () => import("@/components/q2c/charts").then((m) => m.WaterfallChart),
  {
    ssr: false,
    loading: () => <p className="text-sm text-muted-foreground">Loading chart…</p>,
  },
);

export function OrderDetail({ orderId }: { orderId: string }) {
  const [order, setOrder] = useState<Order | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [error, setError] = useState<string | null>(null);
  const showMargin = useQtcUi((s) => s.showMargin);
  const router = useRouter();
  const [generating, setGenerating] = useState(false);
  const [pricingLine, setPricingLine] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const o = await apiFetch<Order>(`/api/v1/orders/${orderId}`);
        const a = await apiFetch<Account>(`/api/v1/accounts/${o.accountId}`);
        if (cancelled) return;
        setOrder(o);
        setAccount(a);
        setError(null);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load order");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [orderId]);

  const [terms, setTerms] = useState<string[]>([]);

  async function generateContract() {
    setGenerating(true);
    setError(null);
    try {
      const c = await apiFetch<Contract>("/api/v1/contracts", {
        method: "POST",
        body: { orderId, ...(terms.length ? { terms } : {}) },
      });
      router.push(`/quote-to-cash/contracts/${c.id}`);
    } catch (e) {
      if (e instanceof ApiClientError && e.body?.error.code === "contract_exists") {
        const id = (e.body.error.details as { contractId?: string } | undefined)?.contractId;
        if (id) {
          router.push(`/quote-to-cash/contracts/${id}`);
          return;
        }
      }
      setError(e instanceof Error ? e.message : "Could not generate contract");
      setGenerating(false);
    }
  }

  async function removeLine(lineId: string) {
    try {
      setOrder(
        await apiFetch<Order>(`/api/v1/orders/${orderId}/lines/${lineId}`, { method: "DELETE" }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not remove line");
    }
  }

  if (error && !order) {
    return (
      <>
        <Breadcrumbs
          items={[
            { label: "Quote-to-Cash" },
            { label: "Orders", href: "/quote-to-cash/orders" },
            { label: "Not found" },
          ]}
        />
        <p role="alert" className="text-danger">
          {error}
        </p>
      </>
    );
  }
  if (!order)
    return (
      <p role="status" className="text-muted-foreground">
        Loading order…
      </p>
    );

  const total = orderTotal(order);
  const rebate = order.lines.reduce((a, l) => a + l.pricing.rebateMinor, 0);
  const cost = order.lines.reduce((a, l) => a + l.pricing.costTotalMinor, 0);

  return (
    <>
      <Breadcrumbs
        items={[
          { label: "Quote-to-Cash" },
          { label: "Orders", href: "/quote-to-cash/orders" },
          { label: order.number },
        ]}
      />
      <RecordHeader
        title={order.number}
        status={<StatusChip status={order.status === "draft" ? "Draft" : "Active"} />}
        meta={
          account ? (
            <>
              for{" "}
              <Link
                href={`/quote-to-cash/accounts/${order.accountId}`}
                className="text-link underline"
              >
                {account.name}
              </Link>
            </>
          ) : null
        }
        actions={
          <>
            <Button asChild variant="outline" size="sm">
              <Link href="/quote-to-cash/catalog">
                <Plus aria-hidden className="size-4" /> Add products
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href={`/quote-to-cash/orders/${order.id}/sheet`}>
                <Table2 aria-hidden className="size-4" /> Pricing sheet
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href={`/quote-to-cash/orders/${order.id}/quote`}>
                <FileText aria-hidden className="size-4" /> Quote
              </Link>
            </Button>
            {order.status === "draft" ? (
              <DeleteRecord
                kind="order"
                id={order.id}
                label={order.number}
                consequence="Its draft contract, if any, goes with it."
                after="/quote-to-cash/orders"
              />
            ) : null}
          </>
        }
      />
      <KeyFigures
        items={[
          { label: "Net total", value: formatMoney(total, order.currency) },
          { label: "Lines", value: order.lines.length },
          { label: "Currency", value: order.currency },
          { label: "Terms", value: termsLabel(order) },
        ]}
      />
      {error ? (
        <p role="alert" className="mt-3 text-danger">
          {error}
        </p>
      ) : null}

      <RecordLayout
        main={
          <section aria-labelledby="lines-h">
            <h2 id="lines-h" className="mb-3 text-lg font-semibold">
              Lines
            </h2>
            {order.lines.length === 0 ? (
              <p className="text-muted-foreground">
                No lines yet. Pick a product in the catalog and choose &ldquo;Add to order&rdquo;.
              </p>
            ) : order.lines.length > 20 ? (
              <div
                className="rounded-2xl border border-border bg-card p-5"
                data-testid="large-order-note"
              >
                <p className="font-medium">{order.lines.length} lines</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Large orders are easier to work in the spreadsheet view: sort, filter, edit
                  quantity, term and discount in place, and apply changes to many lines at once.
                </p>
                <Link
                  href={`/quote-to-cash/orders/${order.id}/sheet`}
                  className="mt-3 inline-flex h-8 items-center rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground"
                >
                  Open the pricing sheet
                </Link>
              </div>
            ) : (
              <ul className="grid gap-4">
                {order.lines.map((l) => (
                  <li key={l.id} className="rounded-xl border border-border bg-card p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h3 className="font-semibold">
                          <Link
                            href={`/quote-to-cash/catalog/${l.productId}`}
                            className="underline-offset-4 hover:underline"
                          >
                            {l.productName}
                          </Link>
                        </h3>
                        <p className="text-sm text-muted-foreground">
                          {l.qty} × {l.termMonths ? `${l.termMonths} months` : "one-time"}
                          {l.selection
                            ? ` · ${Object.entries(l.selection)
                                .filter(([, v]) => v.length)
                                .map(([k, v]) => `${k}: ${v.join("+")}`)
                                .join(", ")}`
                            : ""}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-lg font-bold tabular-nums">
                          {formatMoney(l.pricing.netTotalMinor, order.currency)}
                        </p>
                        {l.pricing.rebateMinor > 0 ? (
                          <p className="text-xs text-muted-foreground">
                            Effective after rebate{" "}
                            {formatMoney(l.pricing.effectiveNetTotalMinor, order.currency)}
                          </p>
                        ) : null}
                        {showMargin ? (
                          <p className="text-xs text-muted-foreground">
                            Margin {formatBps(l.pricing.marginBps)}
                          </p>
                        ) : null}
                      </div>
                    </div>
                    <details className="mt-3">
                      <summary className="cursor-pointer text-sm text-link underline">
                        Price trace
                      </summary>
                      <div className="mt-3 grid gap-4">
                        <WaterfallChart steps={l.pricing.steps} currency={order.currency} />
                        <TraceTable
                          steps={l.pricing.steps}
                          currency={order.currency}
                          showMargin={showMargin}
                        />
                        {l.pricing.schedule.length ? (
                          <ScheduleTable
                            schedule={l.pricing.schedule}
                            currency={order.currency}
                            caption="Schedule by contract year"
                          />
                        ) : null}
                      </div>
                    </details>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {order.status === "draft" && !order.contractId ? (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setPricingLine(l.id)}
                          aria-label={`Edit pricing for ${l.productName}`}
                        >
                          <SlidersHorizontal aria-hidden className="size-4" /> Edit pricing
                        </Button>
                      ) : null}
                      {l.adjust ? <Badge>Deal terms edited</Badge> : null}
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => removeLine(l.id)}
                        aria-label={`Remove ${l.productName}`}
                      >
                        <Trash2 aria-hidden className="size-4" /> Remove
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {pricingLine && order.lines.some((l) => l.id === pricingLine) ? (
              <LinePricingDialog
                key={pricingLine}
                order={order}
                line={order.lines.find((l) => l.id === pricingLine)!}
                open
                onClose={() => setPricingLine(null)}
                onSaved={setOrder}
              />
            ) : null}
          </section>
        }
        rail={
          <>
            <section
              aria-labelledby="totals-h"
              className="rounded-2xl border border-border bg-card p-5"
            >
              <h2 id="totals-h" className="mb-2 text-lg font-semibold">
                Totals
              </h2>
              <dl className="grid gap-2 rounded-xl bg-muted p-4 text-sm">
                <div className="flex items-baseline justify-between">
                  <dt>Net total</dt>
                  <dd className="text-xl font-semibold tabular-nums">
                    {formatMoney(total, order.currency)}
                  </dd>
                </div>
                {rebate > 0 ? (
                  <div className="flex justify-between">
                    <dt>Effective after rebates</dt>
                    <dd className="tabular-nums">{formatMoney(total - rebate, order.currency)}</dd>
                  </div>
                ) : null}
                {showMargin ? (
                  <div className="flex justify-between">
                    <dt>Cost</dt>
                    <dd className="tabular-nums">{formatMoney(cost, order.currency)}</dd>
                  </div>
                ) : null}
              </dl>
              <Button
                size="lg"
                className="mt-3 w-full"
                onClick={generateContract}
                disabled={generating || order.lines.length === 0 || !canGenerateContract(order)}
              >
                <FileSignature aria-hidden className="size-4" />
                {generating ? "Generating…" : "Generate contract"}
              </Button>
              {order.lines.length ? (
                <div className="mt-4">
                  <TermsPicker order={order} value={terms} onChange={setTerms} />
                </div>
              ) : null}
              {order.lines.length === 0 ? (
                <p className="mt-2 text-xs text-muted-foreground">
                  Add at least one line to generate a contract.
                </p>
              ) : null}
            </section>
            <ApprovalCard order={order} onChange={setOrder} />
            <RelatedRecords type="order" id={order.id} refreshKey={generating ? 1 : 0} />
            <HistoryPanel history={order.history} />
            <ActivityPanel
              kind="order"
              id={order.id}
              refreshKey={order.rev * 2 + (generating ? 1 : 0)}
            />
          </>
        }
      />
    </>
  );
}
