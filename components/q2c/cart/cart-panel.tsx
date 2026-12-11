"use client";

import { useEffect, useState } from "react";
import { ShoppingCart, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import { getProduct } from "@/lib/catalog";
import { formatMoney, type Currency } from "@/lib/money";
import type { AccountFields } from "@/lib/accounts/schema";

type CustomerType = AccountFields["customerType"];
import type { Order, OrderLine } from "@/lib/orders/types";
import { priceProductById } from "@/lib/pricing";
import type { Selection } from "@/lib/rules";
import { cartKey, toLineInputs, useCart, useCartStore, type CartItem } from "@/lib/q2c/cart";

const today = () => new Date().toISOString().slice(0, 10);

/** The options picked for a cart item, by label, so two builds of one product can be told apart. */
export function optionSummary(item: CartItem): string {
  const attrs = getProduct(item.productId)?.config?.attributes ?? [];
  const parts: string[] = [];
  for (const a of attrs) {
    const raw = item.selection?.[a.id];
    const ids = (Array.isArray(raw) ? raw : raw ? [raw] : []).filter((v) => v !== "none");
    for (const id of ids) {
      const label = a.options.find((o) => o.id === id)?.label;
      if (label) parts.push(label);
    }
  }
  return parts.join(", ");
}

/** A cart item priced in the browser with the same engine the server uses. A preview: the server reprices on add. */
export function previewNet(
  item: CartItem,
  currency: Currency,
  customerType: CustomerType,
): number | null {
  const r = priceProductById(item.productId, currency, {
    qty: item.qty,
    termMonths: item.termMonths,
    selection: item.selection as Selection | undefined,
    customerType,
    asOf: today(),
    ...(item.discountBps
      ? { adjust: { discountBps: item.discountBps, discountReason: item.discountReason } }
      : {}),
  });
  return r?.ok ? r.netTotalMinor : null;
}

export const itemCount = (n: number) => `${n} item${n === 1 ? "" : "s"}`;

/** The items in a cart, each with its preview price and a remove button. */
export function CartList({
  items,
  currency,
  customerType,
  onRemove,
}: {
  items: CartItem[];
  currency: Currency;
  customerType: CustomerType;
  onRemove: (id: string) => void;
}) {
  return (
    <ul className="grid gap-2 text-sm" data-testid="cart-items">
      {items.map((it) => {
        const p = getProduct(it.productId);
        const net = previewNet(it, currency, customerType);
        const opts = optionSummary(it);
        return (
          <li key={it.id} className="flex items-start justify-between gap-3">
            <span className="min-w-0">
              <span className="block font-medium">{p?.name ?? it.productId}</span>
              <span className="block text-xs text-muted-foreground">
                {it.qty} {p?.unit ?? "unit"}
                {it.qty === 1 ? "" : "s"}
                {it.termMonths ? `, ${it.termMonths} months` : ""}
                {opts ? `, ${opts}` : ""}
                {it.discountBps
                  ? `, ${it.discountBps / 100}% ${it.discountReason ?? "discount"}`
                  : ""}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-1">
              <span className="tabular-nums">
                {net === null ? "Not valid" : formatMoney(net, currency)}
              </span>
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Remove ${p?.name ?? "item"} from the cart`}
                onClick={() => onRemove(it.id)}
              >
                <Trash2 aria-hidden className="size-4" />
              </Button>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** Carts being added right now, by their items, so a second render or effect run cannot add one twice. */
const inFlight = new Set<string>();

/**
 * What was configured in the catalog for this order arrives in its cart on its own: opening the cart adds
 * the staged items to the order in one batch call, priced by the server, so they can be priced and
 * adjusted here straight away. Bundle discounts follow as one line edit, the same edit the cart makes.
 * The calls carry idempotency keys made from the items, so a retry or a second run cannot add twice.
 */
export function SheetCart({
  order,
  customerType,
  locked,
  onAdded,
}: {
  order: Order;
  customerType: CustomerType;
  locked: boolean;
  onAdded: (order: Order, added: number) => void;
}) {
  const key = cartKey(order.id);
  const accountKey = cartKey(null, order.accountId);
  const items = useCart(key);
  const accountItems = useCart(accountKey);
  const remove = useCartStore((s) => s.remove);
  const clear = useCartStore((s) => s.clear);
  const move = useCartStore((s) => s.move);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signature = items.map((i) => i.id).join(",");

  async function commit() {
    if (!key || !items.length || inFlight.has(signature)) return;
    inFlight.add(signature);
    setBusy(true);
    setError(null);
    const idem = `cart:${order.id}:${hashIds(signature)}`;
    try {
      const r = await apiFetch<{ rev: number; added: OrderLine[] }>(
        `/api/v1/orders/${order.id}/lines/batch`,
        { method: "POST", body: { lines: toLineInputs(items) }, idempotencyKey: `${idem}:add` },
      );
      const edits = items.flatMap((it, i) =>
        it.discountBps && r.added[i]
          ? [
              {
                lineId: r.added[i]!.id,
                adjust: { discountBps: it.discountBps, discountReason: it.discountReason },
              },
            ]
          : [],
      );
      const latest = edits.length
        ? await apiFetch<Order>(`/api/v1/orders/${order.id}/lines`, {
            method: "PATCH",
            body: { edits },
            idempotencyKey: `${idem}:edit`,
          })
        : await apiFetch<Order>(`/api/v1/orders/${order.id}`);
      clear(key);
      onAdded(latest, items.length);
    } catch (e) {
      const bad =
        e instanceof ApiClientError
          ? (
              e.body?.error.details as
                { errors?: Array<{ row?: number; message?: string }> } | undefined
            )?.errors?.[0]
          : undefined;
      const first = bad?.message ? `${bad.row ? `item ${bad.row}, ` : ""}${bad.message}` : "";
      setError(
        e instanceof ApiClientError && e.status === 429
          ? "Too many requests. Please wait a moment."
          : `${e instanceof Error ? e.message : "Could not add the items"}${first ? `: ${first}` : ""}`,
      );
    } finally {
      inFlight.delete(signature);
      setBusy(false);
    }
  }

  // Staged items go straight into the cart; nothing for the visitor to click.
  const auto = !locked && items.length > 0;
  useEffect(() => {
    if (!auto) return;
    // After this render, and cancelled if the effect is torn down first (a second development run).
    const t = setTimeout(() => void commit(), 0);
    return () => clearTimeout(t);
    // Once per set of staged items: a failure waits for Try again rather than retrying in a loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, signature]);

  if (!items.length && !accountItems.length) return null;

  return (
    <section
      aria-labelledby="cart-h"
      data-testid="sheet-cart"
      className="mt-4 rounded-xl border border-primary/40 bg-card p-4"
    >
      <h2 id="cart-h" className="flex items-center gap-2 text-base font-semibold">
        <ShoppingCart aria-hidden className="size-4" />
        {items.length ? `Adding ${itemCount(items.length)} from the catalog` : "From the catalog"}
      </h2>
      {accountItems.length && accountKey && key ? (
        <p className="mt-1 flex flex-wrap items-center gap-2 text-sm">
          {itemCount(accountItems.length)} configured for this account without an order.
          <Button variant="outline" size="sm" onClick={() => move(accountKey, key)}>
            Add {accountItems.length === 1 ? "it" : "them"} to this cart
          </Button>
        </p>
      ) : null}
      {items.length ? (
        <>
          {busy ? (
            <p role="status" className="mt-1 text-sm text-muted-foreground">
              Pricing them on the server…
            </p>
          ) : null}
          <div className="mt-3">
            <CartList
              items={items}
              currency={order.currency}
              customerType={customerType}
              onRemove={(id) => key && remove(key, id)}
            />
          </div>
          {!busy ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {!locked && error ? <Button onClick={() => void commit()}>Try again</Button> : null}
              <Button variant="outline" onClick={() => key && clear(key)}>
                Discard {items.length === 1 ? "it" : "them"}
              </Button>
            </div>
          ) : null}
          {locked ? (
            <p className="mt-2 text-sm text-muted-foreground">
              This order has a contract, so lines cannot be added. Start a new order for these
              items.
            </p>
          ) : null}
        </>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      ) : null}
    </section>
  );
}

/** A short, stable key for a set of cart item ids (FNV-1a), for idempotency keys. */
function hashIds(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return `${s.split(",").length}-${h.toString(16).padStart(8, "0")}`;
}
