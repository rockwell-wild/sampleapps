"use client";

import { apiFetch, apiFetchAll } from "@/lib/api/client";
import { loadContractRefs } from "@/components/q2c/order-contracts";
import { isOrderOpen } from "@/lib/orders/lock";
import type { OrderSummary } from "@/lib/orders/summary";
import type { Order } from "@/lib/orders/types";

/**
 * The order a cart goes to: the one the visitor came from, else the account's latest open order, else a
 * new proposal order. One rule for the product page, the desk bundle and the catalog. Only the id is
 * needed, so the list is read as summaries (every page of it).
 */
export async function resolveTargetOrder(
  accountId: string,
  orderId?: string | null,
): Promise<Pick<Order, "id" | "number">> {
  if (orderId) return apiFetch<Order>(`/api/v1/orders/${orderId}`);
  const [{ data: orders }, contracts] = await Promise.all([
    apiFetchAll<OrderSummary>("/api/v1/orders"),
    loadContractRefs(),
  ]);
  const open = [...orders]
    .reverse()
    .find((o) => o.accountId === accountId && isOrderOpen(o, contracts));
  return open ?? apiFetch<Order>("/api/v1/orders", { method: "POST", body: { accountId } });
}
