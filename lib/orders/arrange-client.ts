"use client";

import { ApiClientError, apiFetch } from "@/lib/api/client";
import type { Arrangement } from "./groups";
import type { Order } from "./types";

export interface Arranged {
  rev: number;
  order: string[];
  groups: Record<string, string>;
}

/** Shown when another device, tab or the assistant changed the order first. */
export const ARRANGE_CONFLICT =
  "The lines were changed elsewhere, so this change was not applied. The list now shows the latest order.";

/** Asks the server to reorder and regroup an order's lines (nothing is repriced). */
const arrangeRequest = (orderId: string, a: Arrangement, rev: number) =>
  apiFetch<Arranged>(`/api/v1/orders/${orderId}/arrange`, {
    method: "PATCH",
    body: { ...a, rev },
  });

export type ArrangeResult = { ok: true; arranged: Arranged } | { ok: false; latest: Order };

/**
 * Sends an arrangement computed from the order at `rev`. If the order moved on in the meantime (a
 * drag on another device of a shared workspace, say), the server refuses it rather than undo that
 * change, and this returns the latest order to show instead. Other errors are thrown.
 */
export async function arrangeLines(
  orderId: string,
  rev: number,
  a: Arrangement,
): Promise<ArrangeResult> {
  try {
    return { ok: true, arranged: await arrangeRequest(orderId, a, rev) };
  } catch (e) {
    if (e instanceof ApiClientError && e.status === 409 && e.body?.error.code === "conflict")
      return { ok: false, latest: await apiFetch<Order>(`/api/v1/orders/${orderId}`) };
    throw e;
  }
}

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
