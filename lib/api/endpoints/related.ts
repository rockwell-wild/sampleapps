import "server-only";
import { z } from "zod";
import type { Account } from "@/lib/accounts/schema";
import type { Amendment } from "@/lib/amendments/types";
import type { Asset } from "@/lib/assets/types";
import { loadAccess, need } from "@/lib/access/enforce";
import { notFound } from "@/lib/api/errors";
import { defineEndpoint, json } from "@/lib/api/endpoint";
import { relatedList } from "@/lib/api/responses/records";
import { STATUS_LABEL } from "@/lib/contracts/state";
import type { Contract } from "@/lib/contracts/types";
import { getRecord, listRecords } from "@/lib/data/records";
import { formatMoney } from "@/lib/money";
import { orderNet } from "@/lib/orders/totals";
import type { Order } from "@/lib/orders/types";

export type RelatedType = "account" | "order" | "contract" | "asset" | "amendment";

export interface RelatedItem {
  type: RelatedType;
  id: string;
  label: string;
  status?: string;
  relation: string;
  href: string;
  /** One line of key facts, as a related list row shows them: a total, a date, a quantity. */
  detail?: string;
}

/** 2026-03-01 as Mar 1, 2026: dates in a related list read like the rest of the app. */
const day = (iso: string | null | undefined) =>
  iso
    ? new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-US", {
        timeZone: "UTC",
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "";

const accountItem = (a: Account, relation = "Account"): RelatedItem => ({
  type: "account",
  id: a.id,
  label: a.name,
  relation,
  href: `/quote-to-cash/accounts/${a.id}`,
  detail: `${a.industry}, ${a.currency}`,
});
const orderItem = (o: Order, relation = "Order"): RelatedItem => ({
  type: "order",
  id: o.id,
  label: o.number,
  status: o.status,
  relation,
  href: `/quote-to-cash/orders/${o.id}`,
  detail: `${o.lines.length} line${o.lines.length === 1 ? "" : "s"}, ${formatMoney(orderNet(o), o.currency)}`,
});
const contractItem = (c: Contract, relation = "Contract"): RelatedItem => ({
  type: "contract",
  id: c.id,
  label: c.number,
  status: STATUS_LABEL[c.status],
  relation: c.kind === "amendment" && relation === "Contract" ? "Amend. contract" : relation,
  href: `/quote-to-cash/contracts/${c.id}`,
  detail: `${c.kind === "master" ? "Master agreement" : "Amendment"}, effective ${day(c.effectiveDate)}`,
});
const assetItem = (a: Asset, relation = "Asset"): RelatedItem => ({
  type: "asset",
  id: a.id,
  label: `${a.number} ${a.productName}`,
  status: a.status,
  relation,
  href: `/quote-to-cash/assets/${a.id}`,
  detail: `Qty ${a.qty.toLocaleString("en-US")}${a.termEnd ? `, ends ${day(a.termEnd)}` : ", one-time"}`,
});
const amendmentItem = (a: Amendment, relation = "Amendment"): RelatedItem => ({
  type: "amendment",
  id: a.id,
  label: a.number,
  status: a.status === "active" ? "applied" : "draft",
  relation,
  href: `/quote-to-cash/amendments/${a.id}`,
  detail: `Effective ${day(a.effectiveDate)}`,
});

/**
 * Cross-links derived from foreign keys across the whole chain:
 * Account to Orders to Contracts to Assets to Amendments.
 */
export const listRelated = defineEndpoint({
  name: "related.list",
  method: "GET",
  path: "/api/v1/related",
  output: relatedList,
  input: z.strictObject({
    type: z.enum(["account", "order", "contract", "asset", "amendment"]),
    id: z.string().regex(/^[a-z]{3}_[a-z0-9]{8}$/),
  }),
  async run(ctx, input) {
    await need(ctx, `${input.type}:read`);
    const allowed = (await loadAccess(ctx)).permissions;
    const [orders, contracts, assets, amendments] = await Promise.all([
      listRecords<Order>(ctx, "order"),
      listRecords<Contract>(ctx, "contract"),
      listRecords<Asset>(ctx, "asset"),
      listRecords<Amendment>(ctx, "amendment"),
    ]);
    const out: RelatedItem[] = [];
    const account = (id: string) => getRecord<Account>(ctx, "account", id);

    if (input.type === "account") {
      const a = await account(input.id);
      if (!a) throw notFound("Account");
      orders.filter((o) => o.accountId === a.id).forEach((o) => out.push(orderItem(o)));
      contracts.filter((c) => c.accountId === a.id).forEach((c) => out.push(contractItem(c)));
      assets.filter((x) => x.accountId === a.id).forEach((x) => out.push(assetItem(x)));
      amendments.filter((x) => x.accountId === a.id).forEach((x) => out.push(amendmentItem(x)));
    } else if (input.type === "order") {
      const o = orders.find((x) => x.id === input.id);
      if (!o) throw notFound("Order");
      const a = await account(o.accountId);
      if (a) out.push(accountItem(a));
      const renewed = o.renewsContractId
        ? contracts.find((c) => c.id === o.renewsContractId)
        : undefined;
      if (renewed) out.push(contractItem(renewed, "Renews"));
      contracts.filter((c) => c.orderId === o.id).forEach((c) => out.push(contractItem(c)));
      assets.filter((x) => x.orderId === o.id).forEach((x) => out.push(assetItem(x)));
      amendments.filter((x) => x.orderId === o.id).forEach((x) => out.push(amendmentItem(x)));
    } else if (input.type === "contract") {
      const c = contracts.find((x) => x.id === input.id);
      if (!c) throw notFound("Contract");
      const o = orders.find((x) => x.id === c.orderId);
      if (o) out.push(orderItem(o));
      orders
        .filter((x) => x.renewsContractId === c.id)
        .forEach((x) => out.push(orderItem(x, "Renewal quote")));
      const a = await account(c.accountId);
      if (a) out.push(accountItem(a));
      if (c.parentContractId) {
        const p = contracts.find((x) => x.id === c.parentContractId);
        if (p) out.push(contractItem(p, "Amends"));
      }
      if (c.amendmentId) {
        const am = amendments.find((x) => x.id === c.amendmentId);
        if (am) out.push(amendmentItem(am, "Amendment"));
      }
      if (c.kind === "master") {
        amendments
          .filter((x) => x.parentContractId === c.id)
          .forEach((x) => out.push(amendmentItem(x, "Amended by")));
        assets.filter((x) => x.contractId === c.id).forEach((x) => out.push(assetItem(x)));
      }
    } else if (input.type === "asset") {
      const x = assets.find((y) => y.id === input.id);
      if (!x) throw notFound("Asset");
      const c = contracts.find((y) => y.id === x.contractId);
      if (c) out.push(contractItem(c, "Contract"));
      const o = orders.find((y) => y.id === x.orderId);
      if (o) out.push(orderItem(o));
      const a = await account(x.accountId);
      if (a) out.push(accountItem(a));
      const ids = new Set([
        ...(x.origin.type === "amendment" ? [x.origin.id] : []),
        ...x.revisions.map((r) => r.amendmentId),
      ]);
      amendments
        .filter((y) => ids.has(y.id))
        .forEach((y) => out.push(amendmentItem(y, "Changed by")));
    } else {
      const am = amendments.find((y) => y.id === input.id);
      if (!am) throw notFound("Amendment");
      const parent = contracts.find((y) => y.id === am.parentContractId);
      if (parent) out.push(contractItem(parent, "Amends"));
      const own = am.contractId ? contracts.find((y) => y.id === am.contractId) : null;
      if (own) out.push(contractItem(own, "Amend. contract"));
      const o = orders.find((y) => y.id === am.orderId);
      if (o) out.push(orderItem(o));
      const a = await account(am.accountId);
      if (a) out.push(accountItem(a));
      assets
        .filter((y) => y.origin.id === am.id || y.revisions.some((r) => r.amendmentId === am.id))
        .forEach((y) => out.push(assetItem(y, "Asset")));
    }
    // Links to record types this profile cannot read are left out rather than shown and refused.
    return json({ data: out.filter((r) => allowed.has(`${r.type}:read`)) });
  },
});
