"use client";

import { apiFetch } from "@/lib/api/client";
import { loadContractRefs } from "@/components/q2c/order-contracts";
import { isOrderOpen } from "@/lib/orders/lock";
import type { Order } from "@/lib/orders/types";

/**
 * The order a cart goes to: the one the visitor came from, else the account's latest open order, else a
 * new proposal order. One rule for the product page, the desk bundle and the catalog.
 */
export async function resolveTargetOrder(
  accountId: string,
  orderId?: string | null,
): Promise<Order> {
  if (orderId) return apiFetch<Order>(`/api/v1/orders/${orderId}`);
  const [{ data: orders }, contracts] = await Promise.all([
    apiFetch<{ data: Order[] }>("/api/v1/orders"),
    loadContractRefs(),
  ]);
  const open = [...orders]
    .reverse()
    .find((o) => o.accountId === accountId && isOrderOpen(o, contracts));
  return open ?? apiFetch<Order>("/api/v1/orders", { method: "POST", body: { accountId } });
}
