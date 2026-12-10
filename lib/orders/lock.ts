import type { Order } from "./types";

/**
 * One rule, used by the API (`assertDraft`, signing, restore) and by every screen that offers to change
 * an order: lines and pricing can change only while the order is a draft that no contract was
 * generated from. Once a contract exists, the contract is the deal; delete it to change the order.
 */
export function isOrderOpen(
  order: Pick<Order, "id" | "status" | "contractId">,
  contracts: readonly { orderId: string }[],
): boolean {
  return (
    order.status === "draft" && !order.contractId && !contracts.some((c) => c.orderId === order.id)
  );
}
