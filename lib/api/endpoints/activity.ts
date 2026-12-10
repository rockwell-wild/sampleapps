import "server-only";
import { z } from "zod";
import type { Amendment } from "@/lib/amendments/types";
import type { Asset } from "@/lib/assets/types";
import { defineEndpoint, json } from "@/lib/api/endpoint";
import { activityList } from "@/lib/api/responses/records";
import { loadAccess, need } from "@/lib/access/enforce";
import { notFound } from "@/lib/api/errors";
import type { Contract } from "@/lib/contracts/types";
import { getRecord, listRecords } from "@/lib/data/records";
import type { ActivityEvent, Note } from "@/lib/notes/types";
import type { Obligation } from "@/lib/obligations/types";
import type { Order } from "@/lib/orders/types";
import type { ManualTask } from "@/lib/tasks/types";
import { recordRef } from "./notes";

type Base = { createdAt?: string; updatedAt?: string };

/** An update is worth a line only when it happened after the record was made. */
function edited(rec: Base): ActivityEvent[] {
  if (!rec.createdAt || !rec.updatedAt) return [];
  return Date.parse(rec.updatedAt) - Date.parse(rec.createdAt) > 2000
    ? [{ at: rec.updatedAt, type: "updated", title: "Last edited" }]
    : [];
}

const child = (
  at: string,
  title: string,
  href: string,
  type: ActivityEvent["type"] = "related",
): ActivityEvent => ({ at, type, title, href });

/**
 * GET /api/v1/activity?kind=&id= : a record's timeline, newest first. Derived on read from the
 * record's own timestamps, the contract audit log, records created from it, tasks completed
 * against it, and the notes written on it. Nothing extra is stored.
 */
export const activityEndpoint = defineEndpoint({
  name: "activity.list",
  method: "GET",
  path: "/api/v1/activity",
  output: activityList,
  input: z.strictObject(recordRef),
  async run(ctx, { kind, id }) {
    await need(ctx, `${kind}:read`);
    const rec = await getRecord<Base & Record<string, unknown>>(ctx, kind, id);
    if (!rec) throw notFound("Record");
    // Events about other records appear only to a profile that can read that kind of record.
    const { permissions } = await loadAccess(ctx);
    const reads = (k: string) => permissions.has(`${k}:read`);

    const [orders, contracts, assets, amendments, tasks, notes] = await Promise.all([
      listRecords<Order>(ctx, "order"),
      listRecords<Contract>(ctx, "contract"),
      listRecords<Asset>(ctx, "asset"),
      listRecords<Amendment>(ctx, "amendment"),
      listRecords<ManualTask>(ctx, "task"),
      listRecords<Note>(ctx, "note"),
    ]);
    const ev: ActivityEvent[] = [];
    if (rec.createdAt) ev.push({ at: rec.createdAt, type: "created", title: "Created" });

    if (kind === "contract") {
      const c = rec as unknown as Contract;
      for (const a of c.audit ?? [])
        if (a.type !== "created")
          ev.push({
            at: a.at,
            type: a.type === "signed" ? "signed" : "status",
            title: a.detail,
            detail: a.actor,
          });
      if (!c.audit?.length) ev.push(...edited(rec));
      for (const am of reads("amendment") ? amendments.filter((x) => x.contractId === id) : [])
        ev.push(
          child(
            am.createdAt,
            `Amendment ${am.number} drafted`,
            `/quote-to-cash/amendments/${am.id}`,
          ),
        );
    } else {
      ev.push(...edited(rec));
    }
    if (kind === "order") {
      for (const a of (rec as unknown as Order).approvals ?? [])
        ev.push({
          at: a.at,
          type: "status",
          title:
            a.action === "requested"
              ? "Discount approval requested"
              : a.action === "approved"
                ? "Discounts approved"
                : "Discounts rejected",
          detail: [a.actor, a.comment].filter(Boolean).join(": "),
        });
      for (const c of reads("contract") ? contracts.filter((x) => x.orderId === id) : [])
        ev.push(
          child(c.createdAt, `Contract ${c.number} generated`, `/quote-to-cash/contracts/${c.id}`),
        );
    }
    if (kind === "account") {
      for (const o of reads("order") ? orders.filter((x) => x.accountId === id) : [])
        ev.push(child(o.createdAt, `Order ${o.number} created`, `/quote-to-cash/orders/${o.id}`));
    }
    if (kind === "obligation") {
      const o = rec as unknown as Obligation;
      ev.length = 0;
      ev.push({
        at: o.createdAt,
        type: "created",
        title:
          o.source === "contract"
            ? "Generated when the contract was signed"
            : o.source === "flow"
              ? "Created by a flow"
              : "Created",
      });
      if (o.completedAt)
        ev.push({
          at: o.completedAt,
          type: "status",
          title: o.status === "waived" ? "Waived" : "Completed",
          detail: o.completionNote || undefined,
        });
    }
    if (kind === "asset") {
      const a = rec as unknown as Asset;
      if (a.status === "removed") ev.push({ at: a.updatedAt, type: "status", title: "Removed" });
      const ref = assets.find((x) => x.id === id);
      if (ref?.contractId && reads("contract"))
        ev.push(
          child(
            ref.createdAt,
            "Provisioned from the signed contract",
            `/quote-to-cash/contracts/${ref.contractId}`,
          ),
        );
    }
    if (kind === "amendment") {
      const a = rec as unknown as Amendment;
      if (a.appliedAt)
        ev.push({ at: a.appliedAt, type: "applied", title: "Applied to the contract" });
    }
    const doneHere = (x: ManualTask) =>
      x.link?.kind === kind && x.link.id === id && !!x.completedAt;
    for (const t of reads("task") ? tasks.filter(doneHere) : [])
      ev.push({ at: t.completedAt!, type: "task_done", title: `Task done: ${t.title}` });
    for (const n of notes.filter((x) => x.kind === kind && x.recordId === id))
      ev.push({ at: n.createdAt, type: "note", title: "Note", detail: n.body, noteId: n.id });

    const data = ev.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 100);
    return json({ data });
  },
});
