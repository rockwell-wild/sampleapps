import type { Account } from "@/lib/accounts/schema";
import type { Amendment } from "@/lib/amendments/types";
import type { Asset } from "@/lib/assets/types";
import type { Product } from "@/lib/catalog/types";
import { STATUS_LABEL } from "@/lib/contracts/state";
import type { Contract } from "@/lib/contracts/types";
import type { Order } from "@/lib/orders/types";
import { STATUS_LABEL as OBLIGATION_STATUS_LABEL, type Obligation } from "@/lib/obligations/types";
import type { ManualTask } from "@/lib/tasks/types";

export type SearchKind =
  "account" | "order" | "contract" | "asset" | "amendment" | "task" | "obligation" | "product";

export interface SearchResult {
  kind: SearchKind;
  id: string;
  label: string;
  detail: string;
  href: string;
}

export interface SearchInput {
  accounts: Account[];
  orders: Order[];
  contracts: Pick<Contract, "id" | "number" | "accountId" | "status" | "kind" | "updatedAt">[];
  assets: Asset[];
  amendments: Amendment[];
  tasks: ManualTask[];
  obligations?: Obligation[];
  products: Pick<Product, "id" | "name" | "sku" | "category">[];
}

export const MAX_RESULTS = 20;
const RECENT = 8;

interface Doc extends SearchResult {
  /** Extra words that match but are not shown. */
  hay: string;
  at: string;
}

/** Everything searchable as flat documents: one place decides what a record is called and where it lives. */
function documents(i: SearchInput): Doc[] {
  const name = new Map(i.accounts.map((a) => [a.id, a.name]));
  const acct = (id: string) => name.get(id) ?? "";
  const docs: Doc[] = [];
  const add = (d: Omit<Doc, "hay"> & { extra?: string }) =>
    docs.push({ ...d, hay: `${d.label} ${d.detail} ${d.extra ?? ""}`.toLowerCase() });

  for (const a of i.accounts)
    add({
      kind: "account",
      id: a.id,
      label: a.name,
      detail: `${a.industry}, ${a.currency}`,
      href: `/quote-to-cash/accounts/${a.id}`,
      at: a.updatedAt,
    });
  for (const o of i.orders)
    add({
      kind: "order",
      id: o.id,
      label: o.number,
      detail: `${acct(o.accountId)}, ${o.status}`,
      href: `/quote-to-cash/orders/${o.id}`,
      at: o.updatedAt,
      extra: o.lines.map((l) => l.productName).join(" "),
    });
  for (const c of i.contracts)
    add({
      kind: "contract",
      id: c.id,
      label: c.number,
      detail: `${acct(c.accountId)}, ${STATUS_LABEL[c.status]}`,
      href: `/quote-to-cash/contracts/${c.id}`,
      at: c.updatedAt,
    });
  for (const s of i.assets)
    add({
      kind: "asset",
      id: s.id,
      label: s.number,
      detail: `${s.productName}, ${acct(s.accountId)}`,
      href: `/quote-to-cash/assets/${s.id}`,
      at: s.createdAt,
      extra: s.sku,
    });
  for (const m of i.amendments)
    add({
      kind: "amendment",
      id: m.id,
      label: m.number,
      detail: `${acct(m.accountId)}, ${m.status === "active" ? "applied" : "draft"}`,
      href: `/quote-to-cash/amendments/${m.id}`,
      at: m.updatedAt,
    });
  for (const t of i.tasks)
    add({
      kind: "task",
      id: t.id,
      label: t.title,
      detail: t.status === "done" ? "Task, done" : "Task",
      href: "/quote-to-cash/tasks",
      at: t.updatedAt,
    });
  for (const o of i.obligations ?? [])
    add({
      kind: "obligation",
      id: o.id,
      label: `${o.number} ${o.title}`,
      detail: `Obligation, ${OBLIGATION_STATUS_LABEL[o.status]}, ${o.owner}`,
      href: "/quote-to-cash/obligations",
      at: o.updatedAt,
    });
  for (const p of i.products)
    add({
      kind: "product",
      id: p.id,
      label: p.name,
      detail: `${p.category}, ${p.sku}`,
      href: `/quote-to-cash/catalog/${p.id}`,
      at: "",
      extra: p.sku,
    });
  return docs;
}

const strip = (d: Doc): SearchResult => ({
  kind: d.kind,
  id: d.id,
  label: d.label,
  detail: d.detail,
  href: d.href,
});

/**
 * Global search. Every word must appear somewhere in a record's label or details (case-insensitive).
 * Label matches rank first (exact, then prefix, then contains). With no query it returns the most
 * recently touched records, which is what the palette shows when opened.
 */
export function search(i: SearchInput, query: string): SearchResult[] {
  const docs = documents(i);
  const q = query.trim().toLowerCase();
  if (!q)
    return docs
      .filter((d) => d.kind !== "product" && d.kind !== "task")
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, RECENT)
      .map(strip);
  const words = q.split(/\s+/).filter(Boolean).slice(0, 6);
  const scored: Array<{ d: Doc; score: number }> = [];
  for (const d of docs) {
    if (!words.every((w) => d.hay.includes(w))) continue;
    const label = d.label.toLowerCase();
    const score = label === q ? 0 : label.startsWith(q) ? 1 : label.includes(q) ? 2 : 3;
    scored.push({ d, score });
  }
  scored.sort(
    (a, b) =>
      a.score - b.score || b.d.at.localeCompare(a.d.at) || a.d.label.localeCompare(b.d.label),
  );
  return scored.slice(0, MAX_RESULTS).map((s) => strip(s.d));
}
