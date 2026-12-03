import type { Amendment } from "@/lib/amendments/types";
import type { Asset } from "@/lib/assets/types";
import type { Contract } from "@/lib/contracts/types";
import type { Order } from "@/lib/orders/types";
import type { TaskItem } from "./types";

/** How far ahead a term end becomes a renewal task. */
export const RENEWAL_WINDOW_DAYS = 90;

const addDays = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

export interface DeriveInput {
  orders: Pick<Order, "id" | "number" | "status" | "lines">[];
  contracts: Pick<Contract, "id" | "number" | "status" | "kind" | "orderId" | "reviewers">[];
  assets: Pick<Asset, "id" | "number" | "productName" | "status" | "termEnd">[];
  amendments: Pick<Amendment, "id" | "number" | "status">[];
  /** ISO date of today. */
  today: string;
}

const order = (id: string, label: string) => ({
  kind: "order" as const,
  id,
  label,
  href: `/quote-to-cash/orders/${id}`,
});
const contract = (id: string, label: string) => ({
  kind: "contract" as const,
  id,
  label,
  href: `/quote-to-cash/contracts/${id}`,
});

/**
 * Tasks that follow from the records themselves: what is waiting on the user right now. They are not stored,
 * so they appear when the state calls for them and disappear when it changes (a signed contract needs no signing task).
 */
export function deriveTasks(i: DeriveInput): TaskItem[] {
  const out: TaskItem[] = [];
  const task = (t: Omit<TaskItem, "source" | "status" | "note"> & { note?: string }) =>
    out.push({ source: "auto", status: "open", note: "", ...t });
  const contractOrders = new Set(
    i.contracts.filter((c) => c.kind === "master").map((c) => c.orderId),
  );

  for (const o of i.orders) {
    if (o.status !== "draft") continue;
    if (o.lines.length === 0)
      task({
        id: `auto:empty-order:${o.id}`,
        title: `Add products to ${o.number}`,
        dueDate: null,
        link: order(o.id, o.number),
      });
    else if (!contractOrders.has(o.id))
      task({
        id: `auto:no-contract:${o.id}`,
        title: `Generate the contract for ${o.number}`,
        dueDate: null,
        link: order(o.id, o.number),
      });
  }

  for (const c of i.contracts) {
    if (c.kind !== "master") continue;
    if (c.status === "draft")
      task({
        id: `auto:send-review:${c.id}`,
        title: `Send ${c.number} for review`,
        dueDate: null,
        link: contract(c.id, c.number),
      });
    if (c.status === "in_review") {
      const waiting = (c.reviewers ?? []).filter((r) => r.status === "invited").length;
      task({
        id: `auto:approve:${c.id}`,
        title: `Approve ${c.number}`,
        note: waiting
          ? `${waiting} invited reviewer${waiting === 1 ? " has" : "s have"} not approved yet.`
          : "",
        dueDate: null,
        link: contract(c.id, c.number),
      });
    }
    if (c.status === "approved")
      task({
        id: `auto:sign:${c.id}`,
        title: `Sign ${c.number}`,
        dueDate: null,
        link: contract(c.id, c.number),
      });
  }

  for (const a of i.amendments)
    if (a.status === "draft")
      task({
        id: `auto:amendment:${a.id}`,
        title: `Finish ${a.number}`,
        dueDate: null,
        link: {
          kind: "amendment",
          id: a.id,
          label: a.number,
          href: `/quote-to-cash/amendments/${a.id}`,
        },
      });

  const horizon = addDays(i.today, RENEWAL_WINDOW_DAYS);
  for (const s of i.assets)
    if (s.status === "active" && s.termEnd && s.termEnd <= horizon)
      task({
        id: `auto:renewal:${s.id}`,
        title: `Renewal: ${s.productName} ends ${s.termEnd}`,
        dueDate: s.termEnd,
        link: { kind: "asset", id: s.id, label: s.number, href: `/quote-to-cash/assets/${s.id}` },
      });

  return out;
}
