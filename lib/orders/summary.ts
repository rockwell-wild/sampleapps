import { orderNet } from "./totals";
import type { Order } from "./types";

/**
 * An order without its lines, as `GET /api/v1/orders` returns it: the lines can run to hundreds of KB
 * per order, and a list only needs how many there are and what they come to. `GET /api/v1/orders/:id`
 * returns the full order.
 */
export type OrderSummary = Omit<Order, "lines"> & {
  lineCount: number;
  /** The order's net total in minor units, as `orderNet` computes it from the lines. */
  netMinor: number;
};

export function orderSummary(order: Order): OrderSummary {
  const { lines, ...rest } = order;
  return { ...rest, lineCount: lines.length, netMinor: orderNet(order) };
}
