import "server-only";
import type { Account } from "@/lib/accounts/schema";
import { ApiError, notFound } from "@/lib/api/errors";
import type { HandlerCtx } from "@/lib/api/endpoint";
import type { Contract, ContractVersion } from "@/lib/contracts/types";
import { orderMismatch } from "@/lib/contracts/service";
import { canGenerateContract } from "@/lib/orders/approval";
import type { Order } from "@/lib/orders/types";
import {
  deleteRecord,
  getRecord,
  getRecordAny,
  listRecords,
  putRecord,
  type SoftDeletable,
} from "./records";
import type { BinItem, BinKind } from "./bin-types";

/** The recycle bin: soft delete, restore and permanent removal for accounts, orders and contracts. */

export const BIN_KINDS = ["account", "order", "contract"] as const;
type Rec = { id: string; createdAt: string } & SoftDeletable;

const now = () => new Date().toISOString();
const SIGNED = new Set(["signed", "active"]);
const blocked = (message: string) => new ApiError(409, "not_deletable", message);

const live = <T extends Rec>(ctx: HandlerCtx, kind: BinKind) => listRecords<T>(ctx, kind, "live");
const trashed = <T extends Rec>(ctx: HandlerCtx, kind: BinKind) =>
  listRecords<T>(ctx, kind, "deleted");

async function trash(ctx: HandlerCtx, kind: BinKind, rec: Rec, via?: string) {
  await putRecord(
    ctx,
    kind,
    { ...rec, deletedAt: now(), ...(via ? { deletedVia: via } : {}) },
    false,
  );
}

const orderIsLocked = (o: Order, contracts: Contract[]) =>
  o.status === "active" || contracts.some((c) => c.orderId === o.id && SIGNED.has(c.status));

export async function deleteOrder(ctx: HandlerCtx, id: string) {
  const order = await getRecord<Order>(ctx, "order", id);
  if (!order) throw notFound("Order");
  const contracts = await live<Contract & Rec>(ctx, "contract");
  if (orderIsLocked(order, contracts))
    throw blocked(
      "An order with a signed contract cannot be deleted. Its assets and amendments depend on it.",
    );
  await trash(ctx, "order", order);
  for (const c of contracts.filter((c) => c.orderId === id)) await trash(ctx, "contract", c, id);
}

export async function deleteContract(ctx: HandlerCtx, id: string) {
  const c = await getRecord<Contract>(ctx, "contract", id);
  if (!c) throw notFound("Contract");
  if (SIGNED.has(c.status)) throw blocked("A signed contract cannot be deleted. Amend it instead.");
  if (c.kind === "amendment") throw blocked("An amendment contract cannot be deleted on its own.");
  await trash(ctx, "contract", c);
}

export async function deleteAccount(ctx: HandlerCtx, id: string) {
  const account = await getRecord<Account>(ctx, "account", id);
  if (!account) throw notFound("Account");
  const accounts = await live<Account & Rec>(ctx, "account");
  if (accounts.length <= 1)
    throw blocked("Keep at least one account. Create another before deleting this one.");
  const orders = (await live<Order & Rec>(ctx, "order")).filter((o) => o.accountId === id);
  const contracts = await live<Contract & Rec>(ctx, "contract");
  if (orders.some((o) => orderIsLocked(o, contracts)))
    throw blocked("This account has an order with a signed contract, so it cannot be deleted.");
  await trash(ctx, "account", account);
  for (const o of orders) {
    await trash(ctx, "order", o, id);
    for (const c of contracts.filter((c) => c.orderId === o.id))
      await trash(ctx, "contract", c, id);
  }
}

const kindOf = (k: string): BinKind => {
  if ((BIN_KINDS as readonly string[]).includes(k)) return k as BinKind;
  throw notFound("Item");
};

async function entry(ctx: HandlerCtx, kind: BinKind, id: string) {
  const rec = await getRecordAny<Rec>(ctx, kind, id);
  if (!rec || !rec.deletedAt) throw notFound("Bin item");
  return rec;
}

export async function restoreItem(ctx: HandlerCtx, kindParam: string, id: string) {
  const kind = kindOf(kindParam);
  const rec = await entry(ctx, kind, id);
  if (kind === "order") {
    const o = rec as unknown as Order;
    if (!(await getRecord<Account>(ctx, "account", o.accountId)))
      throw new ApiError(
        409,
        "restore_parent_first",
        "Restore the account this order belongs to first.",
      );
  }
  if (kind === "contract") {
    const c = rec as unknown as Contract;
    const order = await getRecord<Order>(ctx, "order", c.orderId);
    if (!order)
      throw new ApiError(
        409,
        "restore_parent_first",
        "Restore the order this contract belongs to first.",
      );
    // The order may have moved on while the contract was in the bin (it unlocks once the contract is gone).
    if (c.kind === "master") {
      const why =
        (await orderMismatch(ctx, c, order)) ??
        (canGenerateContract(order)
          ? null
          : "The order's discounts need approval before it can have a contract.");
      if (why) throw new ApiError(409, "restore_conflict", why);
    }
  }
  const clear = (r: Rec): Rec => {
    const out = { ...r };
    delete out.deletedAt;
    delete out.deletedVia;
    return out;
  };
  await putRecord(ctx, kind, clear(rec), false);
  // Records that went into the bin together with this one come back with it.
  for (const k of BIN_KINDS)
    for (const r of await trashed<Rec>(ctx, k))
      if (r.deletedVia === id) await putRecord(ctx, k, clear(r), false);
}

async function purgeOne(ctx: HandlerCtx, kind: BinKind, id: string) {
  await deleteRecord(ctx, kind, id);
  if (kind === "contract") {
    for (const v of await listRecords<ContractVersion & { createdAt: string }>(ctx, "contractver"))
      if (v.contractId === id) await deleteRecord(ctx, "contractver", v.id);
  }
}

export async function purgeItem(ctx: HandlerCtx, kindParam: string, id: string) {
  const kind = kindOf(kindParam);
  await entry(ctx, kind, id);
  for (const k of BIN_KINDS)
    for (const r of await trashed<Rec>(ctx, k))
      if (r.deletedVia === id) await purgeOne(ctx, k, r.id);
  await purgeOne(ctx, kind, id);
}

export async function emptyBin(ctx: HandlerCtx): Promise<number> {
  let n = 0;
  for (const k of BIN_KINDS)
    for (const r of await trashed<Rec>(ctx, k)) {
      await purgeOne(ctx, k, r.id);
      n += 1;
    }
  return n;
}

export async function listBin(ctx: HandlerCtx): Promise<BinItem[]> {
  const [accounts, orders, contracts] = await Promise.all([
    trashed<Account & Rec>(ctx, "account"),
    trashed<Order & Rec>(ctx, "order"),
    trashed<Contract & Rec>(ctx, "contract"),
  ]);
  const everyAccount = await listRecords<Account>(ctx, "account", "live");
  const nameOf = new Map<string, string>([...everyAccount, ...accounts].map((a) => [a.id, a.name]));
  const labelOf = new Map<string, { kind: BinKind; label: string }>([
    ...accounts.map((a) => [a.id, { kind: "account" as const, label: a.name }] as const),
    ...orders.map((o) => [o.id, { kind: "order" as const, label: o.number }] as const),
  ]);
  const via = (r: Rec) => {
    const p = r.deletedVia ? labelOf.get(r.deletedVia) : undefined;
    return p && r.deletedVia ? { kind: p.kind, id: r.deletedVia, label: p.label } : null;
  };
  const items: BinItem[] = [
    ...accounts.map((a) => ({
      kind: "account" as const,
      id: a.id,
      label: a.name,
      detail: `${a.industry}, ${a.currency}`,
      deletedAt: a.deletedAt!,
      via: via(a),
    })),
    ...orders.map((o) => ({
      kind: "order" as const,
      id: o.id,
      label: o.number,
      detail: `${nameOf.get(o.accountId) ?? "Account"}, ${o.lines.length} line${o.lines.length === 1 ? "" : "s"}`,
      deletedAt: o.deletedAt!,
      via: via(o),
    })),
    ...contracts.map((c) => ({
      kind: "contract" as const,
      id: c.id,
      label: c.number,
      detail: `${nameOf.get(c.accountId) ?? "Account"}, ${c.status.replace("_", " ")}`,
      deletedAt: c.deletedAt!,
      via: via(c),
    })),
  ];
  return items.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
}
