"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, ShoppingCart } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { apiFetch } from "@/lib/api/client";
import { formatMoney } from "@/lib/money";
import { orderStage, STAGE_LABEL } from "@/lib/orders/stage";
import type { Order } from "@/lib/orders/types";
import { useGuide } from "@/lib/q2c/guide";
import { orderNet } from "@/lib/orders/totals";

/**
 * Shown while configuring for an order: which order, its stage, what is on it and the running total,
 * with one way back. Reloads when `refreshKey` changes (after an add) so the total is never stale.
 */
export function OrderRail({ orderId, refreshKey = 0 }: { orderId: string; refreshKey?: number }) {
  const [order, setOrder] = useState<Order | null>(null);
  const publish = useGuide((g) => g.publish);

  useEffect(() => {
    let off = false;
    apiFetch<Order>(`/api/v1/orders/${orderId}`)
      .then((o) => {
        if (off) return;
        setOrder(o);
        publish({ orderId: o.id, orderNumber: o.number, stage: orderStage(o) });
      })
      .catch(() => {});
    return () => {
      off = true;
    };
  }, [orderId, refreshKey, publish]);

  if (!order) return null;
  const net = orderNet(order);
  return (
    <aside
      aria-label={`Order ${order.number}`}
      data-testid="order-rail"
      className="sticky top-14 z-10 mb-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-xl border border-border bg-card/95 px-4 py-2 text-sm shadow-sm backdrop-blur"
    >
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <ShoppingCart aria-hidden className="size-4 text-muted-foreground" />
        <strong>{order.number}</strong>
        <span className="rounded-full bg-muted px-2 py-0.5 text-xs">
          {STAGE_LABEL[orderStage(order)]}
        </span>
        <span className="text-muted-foreground" data-testid="rail-lines">
          {order.lines.length} line{order.lines.length === 1 ? "" : "s"}
        </span>
        <span className="font-medium tabular-nums" data-testid="rail-total">
          {formatMoney(net, order.currency)}
        </span>
      </p>
      <Link
        href={`/quote-to-cash/orders/${order.id}`}
        className={buttonVariants({ size: "sm", variant: "outline" })}
      >
        Back to the order <ArrowRight aria-hidden className="size-4" />
      </Link>
    </aside>
  );
}
