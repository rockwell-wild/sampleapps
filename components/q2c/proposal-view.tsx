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
import { totalsOf } from "@/lib/orders/totals";
import { userName } from "@/lib/access/model";
import { getProduct } from "@/lib/catalog";
import { formatTerm, summarizeSelection } from "@/lib/contracts/summary";
import { longestTermMonths } from "@/lib/contracts/template";
import { SELLER } from "@/lib/q2c/seller";
import { addDaysIso, DocLabel, docDate, Letterhead } from "@/components/q2c/doc/letterhead";

const VALID_DAYS = 30;

function SummaryFact({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="bg-card px-4 py-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={strong ? "mt-0.5 text-lg font-semibold tabular-nums" : "mt-0.5 font-medium"}>
        {value}
      </dd>
    </div>
  );
}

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

  const { net, list } = totalsOf(order.lines);
  const visuals = deskVisuals(order.lines);
  const ready = order.lines.length > 0 && canGenerateContract(order);
  const longest = longestTermMonths(order.lines);
  const termText = longest ? `up to ${formatTerm(longest)}` : "one-time";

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
        className="doc-paper mx-auto max-w-4xl rounded-2xl border border-border bg-card p-8"
      >
        <Letterhead
          kind="Proposal"
          facts={[
            { label: "Reference", value: order.number },
            { label: "Prepared", value: docDate(order.createdAt) },
            { label: "Valid until", value: docDate(addDaysIso(order.createdAt, VALID_DAYS)) },
          ]}
        />

        <section aria-labelledby="prop-h" className="mt-8">
          <p className="text-sm font-medium text-primary">Prepared for {account.name}</p>
          <h1 id="prop-h" className="mt-1 text-3xl font-semibold tracking-tight">
            Proposal for {account.name}
          </h1>
          <p className="mt-2 max-w-2xl text-muted-foreground">
            {order.lines.length === 1
              ? `One product, ${termText}, as configured with your team.`
              : `${order.lines.length} products, ${termText}, as configured with your team.`}{" "}
            Pricing below is final for this proposal and stays valid for {VALID_DAYS} days.
          </p>
        </section>

        <dl
          aria-label="Summary"
          className="mt-6 grid gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-4"
        >
          <SummaryFact label="Total investment" value={formatMoney(net, order.currency)} strong />
          <SummaryFact label="Term" value={longest ? formatTerm(longest) : "One-time"} />
          <SummaryFact
            label="Your savings"
            value={list > net ? formatMoney(list - net, order.currency) : "None"}
          />
          <SummaryFact label="Payment terms" value={account.paymentTerms} />
        </dl>

        {visuals.length ? (
          <section
            aria-label="Your configuration"
            className={`mt-8 grid gap-4 ${visuals.length > 1 ? "sm:grid-cols-2" : ""}`}
          >
            {visuals.map((v) => (
              <DeskFigure key={v.lineId} visual={v} />
            ))}
          </section>
        ) : null}

        <section aria-labelledby="inc-h" className="mt-8">
          <DocLabel id="inc-h">What is included</DocLabel>
          <div
            className="relative mt-2 overflow-x-auto"
            tabIndex={0}
            role="region"
            aria-label="Included items, scrollable"
          >
            <table className="w-full border-collapse text-sm">
              <caption className="sr-only">Included items</caption>
              <thead>
                <tr className="border-b-2 border-foreground/80 text-left text-xs uppercase tracking-wider text-muted-foreground">
                  <th scope="col" className="py-2 pr-3 font-semibold">
                    Item
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-semibold">
                    Qty
                  </th>
                  <th scope="col" className="px-3 py-2 font-semibold">
                    Term
                  </th>
                  <th scope="col" className="py-2 pl-3 text-right font-semibold">
                    Price
                  </th>
                </tr>
              </thead>
              <tbody>
                {order.lines.map((l) => {
                  const product = getProduct(l.productId);
                  const config = product ? summarizeSelection(product, l.selection) : "";
                  return (
                    <tr key={l.id} className="border-b border-border align-top">
                      <td className="py-3 pr-3">
                        <span className="font-medium">{l.productName}</span>
                        {config && config !== "Standard configuration" ? (
                          <span className="block text-xs text-muted-foreground">{config}</span>
                        ) : null}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">
                        {l.qty.toLocaleString("en-US")}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        {l.termMonths ? `${l.termMonths} months` : "One-time"}
                      </td>
                      <td className="py-3 pl-3 text-right font-medium tabular-nums">
                        {formatMoney(l.pricing.netTotalMinor, order.currency)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <dl className="mt-4 ml-auto grid max-w-xs gap-1 text-sm">
            {list > net ? (
              <>
                <div className="flex justify-between gap-6 text-muted-foreground">
                  <dt>List price</dt>
                  <dd className="tabular-nums">{formatMoney(list, order.currency)}</dd>
                </div>
                <div className="flex justify-between gap-6 text-muted-foreground">
                  <dt>You save</dt>
                  <dd className="tabular-nums" data-testid="proposal-saving">
                    {formatMoney(list - net, order.currency)}
                  </dd>
                </div>
              </>
            ) : null}
            <div className="flex justify-between gap-6 border-t border-border pt-2 text-lg font-semibold">
              <dt>Total</dt>
              <dd className="tabular-nums" data-testid="proposal-total">
                {formatMoney(net, order.currency)}
              </dd>
            </div>
          </dl>
        </section>

        <section aria-labelledby="terms-h" className="mt-8 grid gap-6 sm:grid-cols-2">
          <div>
            <DocLabel id="terms-h">Terms</DocLabel>
            <ul className="mt-2 grid gap-1 text-sm text-muted-foreground">
              <li>Prices are in {order.currency} and exclude taxes.</li>
              <li>Invoices are payable {account.paymentTerms} from the invoice date.</li>
              <li>Multi-year terms are billed annually in advance.</li>
              <li>
                Subject to the Master Services Agreement with {SELLER.name}
                {SELLER.name.endsWith(".") ? "" : "."}
              </li>
            </ul>
          </div>
          <div>
            <DocLabel>Next steps</DocLabel>
            <ol className="mt-2 grid list-decimal gap-1 pl-5 text-sm text-muted-foreground">
              <li>Accept this proposal, or ask for changes below.</li>
              <li>We send the agreement for review and electronic signature.</li>
              <li>Service starts on the agreement&apos;s effective date.</li>
            </ol>
          </div>
        </section>

        {!ready && order.lines.length > 0 ? (
          <p role="note" className="mt-6 rounded-lg border border-border px-3 py-2 text-sm">
            This proposal cannot be accepted yet: discounts are waiting on approval (
            {APPROVAL_LABEL[approvalState(order)]}).
          </p>
        ) : null}

        <div className="mt-8 flex flex-wrap items-center gap-3 border-t border-border pt-6">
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
          <p className="text-xs text-muted-foreground sm:ml-auto">
            Questions? Contact {userName(order.ownerId)} at {SELLER.email}.
          </p>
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
        <p className="mt-8 text-xs text-muted-foreground">
          Sample document with fictional data. Not affiliated with any employer or vendor.
        </p>
      </article>
    </>
  );
}
