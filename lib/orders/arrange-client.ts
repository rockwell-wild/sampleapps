"use client";

import { apiFetch } from "@/lib/api/client";
import type { Arrangement } from "./groups";
import type { Order } from "./types";

export interface Arranged {
  rev: number;
  order: string[];
  groups: Record<string, string>;
}

/** Asks the server to reorder and regroup an order's lines (nothing is repriced). */
export const arrangeRequest = (orderId: string, a: Arrangement) =>
  apiFetch<Arranged>(`/api/v1/orders/${orderId}/arrange`, { method: "PATCH", body: a });

/** Mirrors what the server did onto the order held in memory. */
export function applyArranged(o: Order, r: Arranged): Order {
  const by = new Map(o.lines.map((l) => [l.id, l]));
  const lines = r.order.flatMap((id) => {
    const l = by.get(id);
    if (!l) return [];
    const { group: _g, ...rest } = l;
    void _g;
    return [r.groups[id] ? { ...rest, group: r.groups[id]! } : rest];
  });
  return { ...o, rev: r.rev, lines };
}
