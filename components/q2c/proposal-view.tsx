"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Check, MessageSquareText } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { DeskFigure } from "@/components/q2c/desk/desk-figure";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import type { Account } from "@/lib/accounts/schema";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import type { Contract } from "@/lib/contracts/types";
import { deskVisuals } from "@/lib/desk/order-visual";
import { formatMoney } from "@/lib/money";
import { APPROVAL_LABEL, approvalState, canGenerateContract } from "@/lib/orders/approval";
import type { Order } from "@/lib/orders/types";
import { listOf } from "@/lib/pricing/list";

/**
 * The proposal as the buyer would see it: what they are getting, the price, and two choices.
 * Accepting creates the contract and hands off to the signing flow; requesting changes records a
 * task for the seller. Internal figures (cost, margin) are never shown here.
 * Data is per demo session, so this is a preview of the buyer's page, not a public link.
 */
export function ProposalView({ orderId }: { orderId: string }) {
  const router = useRouter();
  const [order, setOrder] = useState<Order | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const [sent, setSent] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const o = await apiFetch<Order>(`/api/v1/orders/${orderId}`);
        const a = await apiFetch<Account>(`/api/v1/accounts/${o.accountId}`);
        if (alive) {
          setOrder(o);
          setAccount(a);
        }
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : "Could not load the proposal");
      }
    })();
    return () => {
      alive = false;
    };
  }, [orderId]);

  if (error)
    return (
      <p role="alert" className="text-danger">
        {error}
      </p>
    );
  if (!order || !account)
    return (
      <p role="status" className="text-muted-foreground">
        Loading proposal…
      </p>
    );

  const net = order.lines.reduce((a, l) => a + l.pricing.netTotalMinor, 0);
  const list = order.lines.reduce((a, l) => a + listOf(l.pricing), 0);
  const visuals = deskVisuals(order.lines);
  const ready = order.lines.length > 0 && canGenerateContract(order);

  async function accept() {
    setBusy(true);
    setError(null);
    try {
      const c = await apiFetch<Contract>("/api/v1/contracts", {
        method: "POST",
        body: { orderId },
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
      setError(e instanceof Error ? e.message : "Could not accept the proposal");
      setBusy(false);
    }
  }

  async function requestChanges() {
    setBusy(true);
    setError(null);
    try {
      await apiFetch("/api/v1/tasks", {
        method: "POST",
        body: {
          title: `${account!.name} asked for changes to ${order!.number}`,
          note: note.trim().slice(0, 300),
          link: { kind: "order", id: orderId },
        },
      });
      setSent(true);
      setAsking(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send your request");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Breadcrumbs
        items={[
          { label: "Quote-to-Cash" },
          { label: "Orders", href: "/quote-to-cash/orders" },
          { label: order.number, href: `/quote-to-cash/orders/${order.id}` },
          { label: "Customer view" },
        ]}
      />
      <p className="mb-3 text-sm text-muted-foreground">
        This is the page your customer would see. Cost and margin are not shown.{" "}
        <Link href={`/quote-to-cash/orders/${order.id}`} className="text-link underline">
          Back to the order
        </Link>
      </p>

      <article
        aria-label={`Proposal for ${account.name}`}
        data-testid="proposal"
        className="mx-auto max-w-4xl rounded-2xl border border-border bg-card p-8"
      >
        <p className="text-sm text-muted-foreground">Proposal {order.number}</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">A setup for {account.name}</h1>

        {visuals.length ? (
          <section
            aria-label="Your configuration"
            className={`mt-6 grid gap-4 ${visuals.length > 1 ? "sm:grid-cols-2" : ""}`}
          >
            {visuals.map((v) => (
              <DeskFigure key={v.lineId} visual={v} />
            ))}
          </section>
        ) : null}

        <section aria-labelledby="inc-h" className="mt-6">
          <h2 id="inc-h" className="text-lg font-semibold">
            What is included
          </h2>
          <ul className="mt-2 divide-y divide-border">
            {order.lines.map((l) => (
              <li key={l.id} className="flex flex-wrap items-baseline justify-between gap-3 py-2">
                <span>
                  <span className="font-medium">{l.productName}</span>
                  <span className="ml-2 text-sm text-muted-foreground">
                    {l.qty.toLocaleString("en-US")} {l.qty === 1 ? "unit" : "units"}
                    {l.termMonths ? `, ${l.termMonths} months` : ""}
                  </span>
                </span>
                <span className="tabular-nums">
                  {formatMoney(l.pricing.netTotalMinor, order.currency)}
                </span>
              </li>
            ))}
          </ul>
          <dl className="mt-3 ml-auto grid max-w-xs gap-1">
            {list > net ? (
              <div className="flex justify-between gap-6 text-muted-foreground">
                <dt>You save</dt>
                <dd className="tabular-nums" data-testid="proposal-saving">
                  {formatMoney(list - net, order.currency)}
                </dd>
              </div>
            ) : null}
            <div className="flex justify-between gap-6 border-t border-border pt-2 text-lg font-semibold">
              <dt>Total</dt>
              <dd className="tabular-nums" data-testid="proposal-total">
                {formatMoney(net, order.currency)}
              </dd>
            </div>
          </dl>
        </section>

        {!ready && order.lines.length > 0 ? (
          <p role="note" className="mt-4 rounded-lg border border-border px-3 py-2 text-sm">
            This proposal cannot be accepted yet: discounts are waiting on approval (
            {APPROVAL_LABEL[approvalState(order)]}).
          </p>
        ) : null}

        <div className="mt-6 flex flex-wrap gap-3">
          <Button size="lg" onClick={accept} disabled={busy || !ready}>
            <Check aria-hidden className="size-4" /> Accept and continue
          </Button>
          <Button
            size="lg"
            variant="outline"
            onClick={() => setAsking((v) => !v)}
            disabled={busy || sent}
            aria-expanded={asking}
          >
            <MessageSquareText aria-hidden className="size-4" /> Request changes
          </Button>
        </div>

        {asking ? (
          <div className="mt-4 grid max-w-xl gap-2">
            <Field id="change-note" label="What would you like changed?">
              {(a) => (
                <textarea
                  {...a}
                  value={note}
                  maxLength={300}
                  rows={3}
                  onChange={(e) => setNote(e.target.value)}
                  className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm"
                />
              )}
            </Field>
            <div>
              <Button onClick={requestChanges} disabled={busy || !note.trim()}>
                Send request
              </Button>
            </div>
          </div>
        ) : null}
        {sent ? (
          <p role="status" className="mt-4 text-success" data-testid="changes-sent">
            Thanks. Your request was sent to the seller as a task.
          </p>
        ) : null}
      </article>
    </>
  );
}
