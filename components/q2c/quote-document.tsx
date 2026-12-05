"use client";

import { optionRows } from "@/lib/orders/groups";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Printer } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { Button } from "@/components/ui/button";
import type { Account } from "@/lib/accounts/schema";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import { formatMoney } from "@/lib/money";
import { APPROVAL_LABEL, approvalState, discountSummary } from "@/lib/orders/approval";
import type { Order, OrderLine } from "@/lib/orders/types";
import { DeskFigure } from "@/components/q2c/desk/desk-figure";
import { deskVisuals } from "@/lib/desk/order-visual";
import { listOf } from "@/lib/pricing/list";

const VALID_DAYS = 30;
const SELLER = {
  name: "Fernvale Commercial",
  lines: ["100 Example Way", "Sampleton, EX 00000", "sales@fernvale.example"],
};

const describe = (l: OrderLine) =>
  optionRows(l)
    .map((o) => `${o.attribute}: ${o.values.join(" + ")}`)
    .join(", ");

const term = (l: OrderLine) => (l.termMonths ? `${l.termMonths} mo` : "One-time");

const addDays = (iso: string, days: number) => {
  const d = new Date(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/**
 * A print-ready quote for an order. The app chrome is hidden when printing, so the browser's
 * "Save as PDF" produces a clean document. Internal figures (cost, margin) are never shown.
 */
export function QuoteDocument({ orderId }: { orderId: string }) {
  const [order, setOrder] = useState<Order | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [error, setError] = useState<string | null>(null);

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
        if (alive) setError(e instanceof ApiClientError ? e.message : "Could not load the quote");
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
        Loading quote…
      </p>
    );

  const cur = order.currency;
  const net = order.lines.reduce((a, l) => a + l.pricing.netTotalMinor, 0);
  const list = order.lines.reduce((a, l) => a + listOf(l.pricing), 0);
  const rebate = order.lines.reduce((a, l) => a + l.pricing.rebateMinor, 0);
  const approval = approvalState(order);
  const pending = approval === "required" || approval === "pending" || approval === "rejected";
  const quoteNo = `QUO-${order.number.replace(/\D/g, "")}`;
  const date = order.createdAt.slice(0, 10);

  return (
    <>
      <div className="print:hidden">
        <Breadcrumbs
          items={[
            { label: "Quote-to-Cash" },
            { label: "Orders", href: "/quote-to-cash/orders" },
            { label: order.number, href: `/quote-to-cash/orders/${order.id}` },
            { label: "Quote" },
          ]}
        />
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">
            Use Print, then choose Save as PDF. Only the document is printed.
          </p>
          <div className="flex items-center gap-3">
            <Button asChild variant="outline">
              <Link href={`/quote-to-cash/orders/${order.id}`}>Back to order</Link>
            </Button>
            <Button onClick={() => window.print()}>
              <Printer aria-hidden className="size-4" /> Print or save as PDF
            </Button>
          </div>
        </div>
      </div>

      <article
        aria-label={`Quote ${quoteNo}`}
        data-testid="quote-document"
        className="mx-auto max-w-4xl rounded-2xl border border-border bg-card p-8 text-sm print:max-w-none print:rounded-none print:border-0 print:p-0"
      >
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-5">
          <div>
            <p className="text-lg font-semibold">{SELLER.name}</p>
            {SELLER.lines.map((l) => (
              <p key={l} className="text-muted-foreground">
                {l}
              </p>
            ))}
          </div>
          <div className="text-right">
            <h1 className="text-2xl font-semibold tracking-tight">Quote</h1>
            <dl className="mt-1 grid grid-cols-[auto_auto] justify-end gap-x-3 text-muted-foreground">
              <dt>Number</dt>
              <dd className="text-foreground">{quoteNo}</dd>
              <dt>Date</dt>
              <dd className="text-foreground">{date}</dd>
              <dt>Valid until</dt>
              <dd className="text-foreground">{addDays(order.createdAt, VALID_DAYS)}</dd>
              <dt>Currency</dt>
              <dd className="text-foreground">{cur}</dd>
            </dl>
          </div>
        </header>

        {pending ? (
          <p
            role="note"
            className="mt-4 rounded-lg border border-border px-3 py-2 font-medium"
            data-testid="quote-draft-note"
          >
            Draft: discounts on this quote are not approved yet ({APPROVAL_LABEL[approval]}).
          </p>
        ) : null}

        <section aria-label="Customer" className="mt-5 grid gap-6 sm:grid-cols-2">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Prepared for
            </h2>
            <p className="mt-1 font-medium">{account.name}</p>
            <p>{account.address.line1}</p>
            <p>
              {account.address.city}, {account.address.region} {account.address.postalCode},{" "}
              {account.address.country}
            </p>
          </div>
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Billing contact
            </h2>
            <p className="mt-1 font-medium">{account.billingContact.name}</p>
            <p>{account.billingContact.email}</p>
            <p>Payment terms: {account.paymentTerms}</p>
          </div>
        </section>

        {deskVisuals(order.lines).length ? (
          <section aria-label="Configuration" className="mt-6 grid gap-4 sm:grid-cols-2">
            {deskVisuals(order.lines).map((v) => (
              <DeskFigure key={v.lineId} visual={v} className="break-inside-avoid" />
            ))}
          </section>
        ) : null}

        <div
          className="mt-6 relative overflow-x-auto"
          tabIndex={0}
          role="region"
          aria-label="Quoted items, scrollable"
        >
          <table className="w-full border-collapse">
            <caption className="sr-only">Quoted items</caption>
            <thead>
              <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th scope="col" className="py-2 pr-3 font-semibold">
                  Item
                </th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">
                  Qty
                </th>
                <th scope="col" className="px-3 py-2 font-semibold">
                  Term
                </th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">
                  List
                </th>
                <th scope="col" className="py-2 pl-3 text-right font-semibold">
                  Net
                </th>
              </tr>
            </thead>
            <tbody>
              {order.lines.map((l) => (
                <tr key={l.id} className="break-inside-avoid border-b border-border align-top">
                  <td className="py-2 pr-3">
                    <span className="font-medium">{l.productName}</span>
                    <span className="block text-xs text-muted-foreground">
                      {l.sku}
                      {describe(l) ? `, ${describe(l)}` : ""}
                    </span>
                    {discountSummary(l) ? (
                      <span className="block text-xs text-muted-foreground">
                        Negotiated discount {discountSummary(l)}
                        {l.adjust?.periodDiscountBps?.some((b) => b > 0) ? " by period" : ""}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {l.qty.toLocaleString("en-US")}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">{term(l)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatMoney(listOf(l.pricing), cur)}
                  </td>
                  <td className="py-2 pl-3 text-right font-medium tabular-nums">
                    {formatMoney(l.pricing.netTotalMinor, cur)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <dl className="mt-5 ml-auto grid max-w-xs gap-1 break-inside-avoid">
          <div className="flex justify-between gap-6 text-muted-foreground">
            <dt>List total</dt>
            <dd className="tabular-nums">{formatMoney(list, cur)}</dd>
          </div>
          <div className="flex justify-between gap-6 text-muted-foreground">
            <dt>Discounts and adjustments</dt>
            <dd className="tabular-nums">{formatMoney(net - list, cur)}</dd>
          </div>
          <div className="flex justify-between gap-6 border-t border-border pt-2 text-base font-semibold">
            <dt>Net total</dt>
            <dd className="tabular-nums">{formatMoney(net, cur)}</dd>
          </div>
          {rebate > 0 ? (
            <div className="flex justify-between gap-6 text-muted-foreground">
              <dt>After rebates</dt>
              <dd className="tabular-nums">{formatMoney(net - rebate, cur)}</dd>
            </div>
          ) : null}
        </dl>

        <footer className="mt-8 border-t border-border pt-4 text-xs text-muted-foreground">
          <p>
            Prices exclude taxes. This quote is valid for {VALID_DAYS} days from the date above and
            is subject to the Master Services Agreement. Multi-year terms are billed annually in
            advance.
          </p>
          <p className="mt-1">
            Sample document with fictional data. Not affiliated with any employer or vendor.
          </p>
        </footer>
      </article>
    </>
  );
}
