import "server-only";
import { z } from "zod";
import type { Account } from "@/lib/accounts/schema";
import { notFound } from "@/lib/api/errors";
import { defineEndpoint, json } from "@/lib/api/endpoint";
import { STATUS_LABEL } from "@/lib/contracts/state";
import type { Contract } from "@/lib/contracts/types";
import { getRecord, listRecords } from "@/lib/data/records";
import type { Order } from "@/lib/orders/types";

export type RelatedType = "account" | "order" | "contract";

export interface RelatedItem {
  type: RelatedType;
  id: string;
  label: string;
  status?: string;
  relation: string;
  href: string;
}

const accountItem = (a: Account, relation: string): RelatedItem => ({
  type: "account",
  id: a.id,
  label: a.name,
  relation,
  href: "/quote-to-cash/account",
});
const orderItem = (o: Order, relation: string): RelatedItem => ({
  type: "order",
  id: o.id,
  label: o.number,
  status: o.status,
  relation,
  href: `/quote-to-cash/orders/${o.id}`,
});
const contractItem = (c: Contract, relation: string): RelatedItem => ({
  type: "contract",
  id: c.id,
  label: c.number,
  status: STATUS_LABEL[c.status],
  relation,
  href: `/quote-to-cash/contracts/${c.id}`,
});

/** Cross-links derived from foreign keys: Account to Orders to Contracts (assets and amendments arrive in M5). */
export const listRelated = defineEndpoint({
  name: "related.list",
  method: "GET",
  path: "/api/v1/related",
  input: z.strictObject({
    type: z.enum(["account", "order", "contract"]),
    id: z.string().regex(/^[a-z]{3}_[a-z0-9]{8}$/),
  }),
  async run(ctx, input) {
    const [orders, contracts] = await Promise.all([
      listRecords<Order>(ctx, "order"),
      listRecords<Contract>(ctx, "contract"),
    ]);
    const out: RelatedItem[] = [];
    if (input.type === "account") {
      const a = await getRecord<Account>(ctx, "account", input.id);
      if (!a) throw notFound("Account");
      for (const o of orders.filter((o) => o.accountId === a.id)) out.push(orderItem(o, "Order"));
      for (const c of contracts.filter((c) => c.accountId === a.id))
        out.push(contractItem(c, "Contract"));
    } else if (input.type === "order") {
      const o = orders.find((x) => x.id === input.id);
      if (!o) throw notFound("Order");
      const a = await getRecord<Account>(ctx, "account", o.accountId);
      if (a) out.push(accountItem(a, "Account"));
      for (const c of contracts.filter((c) => c.orderId === o.id))
        out.push(contractItem(c, "Contract"));
    } else {
      const c = contracts.find((x) => x.id === input.id);
      if (!c) throw notFound("Contract");
      const o = orders.find((x) => x.id === c.orderId);
      if (o) out.push(orderItem(o, "Order"));
      const a = await getRecord<Account>(ctx, "account", c.accountId);
      if (a) out.push(accountItem(a, "Account"));
    }
    return json({ data: out });
  },
});
