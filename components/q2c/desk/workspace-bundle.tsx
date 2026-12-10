"use client";

import type { OrderSummary } from "@/lib/orders/summary";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Gift } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Select } from "@/components/ui/field";
import type { Account } from "@/lib/accounts/schema";
import { ApiClientError, apiFetch, apiFetchAll } from "@/lib/api/client";
import { isOrderOpen } from "@/lib/orders/lock";
import { loadContractRefs } from "@/components/q2c/order-contracts";
import { getProduct, localizeProduct } from "@/lib/catalog";
import type { Product } from "@/lib/catalog/types";
import { formatMoney, type Currency } from "@/lib/money";
import type { Order, OrderLine } from "@/lib/orders/types";
import { priceLine } from "@/lib/pricing";
import type { Selection } from "@/lib/rules";

const today = () => new Date().toISOString().slice(0, 10);
import { BUNDLE_GROUP } from "@/lib/orders/groups";

const BUNDLE_REASON = "Workspace bundle";

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * "Complete the setup": the products that go with this one, priced at the same quantity, with the
 * bundle discount applied as a recorded line discount. One click adds the main product and the picked
 * extras to the order; the discount shows up in each line's price trace like any negotiated discount.
 */
export function WorkspaceBundle({
  product,
  selection,
  qty,
  currency,
  account,
  mainValid,
  orderId,
  onPicks,
  onAdded,
}: {
  product: Product;
  selection: Selection;
  qty: number;
  currency: Currency;
  account: Account | null;
  /** Whether the main product's current configuration can be added. */
  mainValid: boolean;
  /** The order the user is configuring for, when they came from one. */
  orderId?: string;
  /** Tells the preview which extras are ticked, and the chair's colour. */
  onPicks?: (p: { chair: string | null; mat: boolean }) => void;
  /** Called after the lines were added, so the page can refresh its order summary. */
  onAdded?: () => void;
}) {
  const bps = product.bundleDiscountBps ?? 0;
  const customerType = account?.customerType ?? "existing";
  const pairs = useMemo(
    () =>
      (product.pairsWith ?? []).flatMap((p) => {
        const base = getProduct(p.productId);
        return base ? [{ ...p, product: localizeProduct(base, currency) }] : [];
      }),
    [product.pairsWith, currency],
  );

  const [picked, setPicked] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(pairs.map((p) => [p.productId, false])),
  );
  const [colors, setColors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string; href?: string }>();

  const frame = one(selection.frame);
  const selectionFor = (p: (typeof pairs)[number]): Selection | undefined => {
    const cfg = p.product.config;
    if (!cfg) return undefined;
    const attr = cfg.attributes[0]!;
    const wanted =
      colors[p.productId] ??
      (p.matchSelection === "frame-color" && frame && attr.options.some((o) => o.id === frame)
        ? frame
        : one(p.product.defaultSelection?.[attr.id]));
    return { [attr.id]: wanted };
  };

  const rows = pairs.map((p) => {
    const sel = selectionFor(p);
    const input = { qty, termMonths: 0, selection: sel, customerType, asOf: today() };
    const full = priceLine(p.product, currency, input);
    const deal = priceLine(p.product, currency, {
      ...input,
      adjust: { discountBps: bps, discountReason: BUNDLE_REASON },
    });
    return { ...p, sel, full, deal };
  });
  const chosen = rows.filter((r) => picked[r.productId] && r.deal.ok);
  const save = chosen.reduce(
    (n, r) => n + (r.full.ok && r.deal.ok ? r.full.netTotalMinor - r.deal.netTotalMinor : 0),
    0,
  );
  const chairRow = chosen.find((r) => r.productId === "altis-chair");
  const chairColor = chairRow ? (one(chairRow.sel?.color) ?? "black") : null;
  const matPicked = chosen.some((r) => r.productId === "altis-desk-mat");
  useEffect(() => {
    onPicks?.({ chair: chairColor, mat: matPicked });
  }, [onPicks, chairColor, matPicked]);
  const dealTotal = chosen.reduce((n, r) => n + (r.deal.ok ? r.deal.netTotalMinor : 0), 0);

  async function addAll() {
    if (!account) return;
    setBusy(true);
    setMessage(undefined);
    try {
      let order: Pick<Order, "id" | "number"> | undefined;
      if (orderId) order = await apiFetch<Order>(`/api/v1/orders/${orderId}`);
      else {
        const [{ data: orders }, contracts] = await Promise.all([
          apiFetchAll<OrderSummary>("/api/v1/orders"),
          loadContractRefs(),
        ]);
        order = [...orders]
          .reverse()
          .find((o) => o.accountId === account.id && isOrderOpen(o, contracts));
      }
      order ??= await apiFetch<Order>("/api/v1/orders", {
        method: "POST",
        body: { accountId: account.id },
      });
      const lines = [
        {
          productId: product.id,
          qty,
          termMonths: 0,
          selection,
          ...(chosen.length ? { group: BUNDLE_GROUP } : {}),
        },
        ...chosen.map((r) => ({
          productId: r.productId,
          qty,
          termMonths: 0,
          selection: r.sel,
          group: BUNDLE_GROUP,
        })),
      ];
      const added = await apiFetch<{ rev: number; added: OrderLine[] }>(
        `/api/v1/orders/${order.id}/lines/batch`,
        { method: "POST", body: { lines } },
      );
      if (bps > 0 && chosen.length)
        await apiFetch(`/api/v1/orders/${order.id}/lines`, {
          method: "PATCH",
          body: {
            edits: added.added.slice(1).map((l) => ({
              lineId: l.id,
              adjust: { discountBps: bps, discountReason: BUNDLE_REASON },
            })),
          },
        });
      onAdded?.();
      setMessage({
        kind: "ok",
        text: `Added the desk${chosen.length ? ` and ${chosen.length} more item${chosen.length === 1 ? "" : "s"}` : ""} to ${order.number}.`,
        href: `/quote-to-cash/orders/${order.id}`,
      });
    } catch (e) {
      setMessage({
        kind: "error",
        text:
          e instanceof ApiClientError && e.status === 429
            ? "Too many requests. Please wait a moment."
            : e instanceof Error
              ? e.message
              : "Could not add the bundle",
      });
    } finally {
      setBusy(false);
    }
  }

  if (!pairs.length) return null;
  return (
    <section
      aria-labelledby="bundle-h"
      className="grid gap-3 rounded-xl border border-border bg-card p-5"
      data-testid="workspace-bundle"
    >
      <div>
        <h2 id="bundle-h" className="flex items-center gap-2 text-lg font-semibold">
          <Gift aria-hidden className="size-5" /> Complete the setup
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Add these at the same quantity and take {bps / 100}% off each of them. The discount is
          recorded on the order line like any negotiated discount.
        </p>
      </div>
      <ul className="grid gap-3">
        {rows.map((r) => {
          const attr = r.product.config?.attributes[0];
          const id = `bundle-${r.productId}`;
          return (
            <li key={r.productId} className="grid gap-2 rounded-lg border border-border p-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <label htmlFor={id} className="flex flex-1 basis-64 items-start gap-3">
                  <input
                    id={id}
                    type="checkbox"
                    className="mt-1 size-4 accent-[var(--primary)]"
                    checked={!!picked[r.productId]}
                    onChange={(e) => setPicked({ ...picked, [r.productId]: e.target.checked })}
                  />
                  <span>
                    <span className="block text-sm font-medium">{r.product.name}</span>
                    <span className="block text-xs text-muted-foreground">{r.reason}</span>
                  </span>
                </label>
                <div className="text-right text-sm tabular-nums">
                  {r.deal.ok && r.full.ok ? (
                    <>
                      <span className="block font-medium" data-testid={`${id}-price`}>
                        {formatMoney(r.deal.netTotalMinor, currency)}
                      </span>
                      <span className="block text-xs text-muted-foreground line-through">
                        {formatMoney(r.full.netTotalMinor, currency)}
                      </span>
                    </>
                  ) : (
                    <span className="text-xs text-muted-foreground">Enter a valid quantity</span>
                  )}
                </div>
              </div>
              {attr && r.sel ? (
                <label className="flex items-center gap-2 pl-7 text-xs text-muted-foreground">
                  {attr.label}
                  <Select
                    className="h-8 w-auto text-xs"
                    value={one(r.sel[attr.id]) ?? ""}
                    onChange={(e) => setColors({ ...colors, [r.productId]: e.target.value })}
                    aria-label={`${r.product.name} ${attr.label.toLowerCase()}`}
                  >
                    {attr.options.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.label}
                      </option>
                    ))}
                  </Select>
                  {r.matchSelection === "frame-color" && one(r.sel[attr.id]) === frame
                    ? "Matches the desk frame"
                    : null}
                </label>
              ) : null}
            </li>
          );
        })}
      </ul>
      <p className="text-sm" aria-live="polite" data-testid="bundle-summary">
        {chosen.length ? (
          <>
            Extras {formatMoney(dealTotal, currency)}, you save{" "}
            <strong>{formatMoney(save, currency)}</strong>.
          </>
        ) : (
          "Pick an item to see the bundle price."
        )}
      </p>
      <div>
        <Button onClick={() => void addAll()} disabled={!account || !mainValid || busy}>
          {busy
            ? "Adding…"
            : `Add desk${chosen.length ? ` and ${chosen.length} item${chosen.length === 1 ? "" : "s"}` : ""} to order`}
        </Button>
        {!account ? (
          <p className="mt-2 text-xs text-muted-foreground">
            An account is needed to add lines to an order.
          </p>
        ) : !mainValid ? (
          <p className="mt-2 text-xs text-muted-foreground">
            Finish the desk configuration to add the bundle.
          </p>
        ) : null}
      </div>
      <div aria-live="polite">
        {message ? (
          message.href ? (
            <div
              role="status"
              data-testid="bundle-added"
              className="rounded-lg border border-border bg-muted p-4"
            >
              <p className="font-semibold text-success">{message.text}</p>
              <Link href={message.href} className={buttonVariants({ className: "mt-3" })}>
                {orderId ? "Back to the order for pricing" : "Go to order"}{" "}
                <ArrowRight aria-hidden className="size-4" />
              </Link>
            </div>
          ) : (
            <p role="alert" className="text-sm text-danger">
              {message.text}
            </p>
          )
        ) : null}
      </div>
    </section>
  );
}
