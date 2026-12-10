import "server-only";
import { tool } from "ai";
import { z } from "zod";
import {
  createOrder,
  addOrderLine,
  arrangeOrderLines,
  addOrderLinesBatch,
  getOrder,
  listOrders,
} from "@/lib/api/endpoints/orders";
import { buildDesk } from "@/lib/desk/model";
import { currentOutcome, whatIf, type Outcome } from "@/lib/orders/deal-health";
import { formatBps } from "@/lib/money";
import { describePlan, planDiscount } from "@/lib/orders/discount-plan";
import { assertDraft } from "@/lib/orders/lines";
import { groupLines, moveLine, ungroupLines, type Arrangement } from "@/lib/orders/groups";
import { lineInputSchema } from "@/lib/api/endpoints/schemas";
import { getProduct } from "@/lib/catalog";
import { formatMoney } from "@/lib/money";
import type { Order } from "@/lib/orders/types";
import { CHAT } from "../config";
import { readAs } from "../read";
import { isError, runEndpointAll } from "../run";
import type { OrderSummary } from "@/lib/orders/summary";
import { orderCard, orderDetailView, orderView } from "../summarize";
import { type Kit, asId, type Body } from "./kit";

/** Orders: create, add lines, the desk bundle, deal health, discounts (confirmed by the visitor), line order, read. */
export function ordersTools(k: Kit) {
  const { rc, ok, err, guarded, call, hc, clean, refusedFor, pendingOutput } = k;
  return {
    create_order: tool({
      description: "Create a draft order linked to an account.",
      inputSchema: z.strictObject({ accountId: asId.account }),
      execute: guarded(async (i: { accountId: string }) =>
        call<Order>(createOrder, i, {}, (o) => ({ data: orderView(o), card: orderCard(o) })),
      ),
    }),

    add_line_to_order: tool({
      description: "Price a product line on the server and add it to a draft order.",
      inputSchema: lineInputSchema.extend({ orderId: asId.order }),
      execute: guarded(async (i: z.infer<typeof lineInputSchema> & { orderId: string }) => {
        const { orderId, ...line } = i;
        return call<Order>(addOrderLine, line, { id: orderId }, (o) => ({
          data: orderView(o),
          card: orderCard(o),
        }));
      }),
    }),

    build_desk_setup: tool({
      description:
        "Add a configured Altis standing desk to a DRAFT order in one step, optionally with the matching office chair and desk mat. Start from a pre-built configuration (starter, home_office, studio, executive) and override any options. Adds no discount. Use search_catalog or get_product first only if you need option ids.",
      inputSchema: z.strictObject({
        orderId: asId.order,
        preset: z.enum(["starter", "home_office", "studio", "executive"]).optional(),
        selection: z.record(z.string(), z.union([z.string(), z.array(z.string())])).optional(),
        qty: z.number().int().min(1).max(1000).optional(),
        chair: z.enum(["match", "black", "silver", "white", "navy", "sage"]).optional(),
        mat: z.boolean().optional(),
      }),
      execute: guarded(
        async (i: {
          orderId: string;
          preset?: string;
          selection?: Body;
          qty?: number;
          chair?: string;
          mat?: boolean;
        }) => {
          const desk = getProduct("altis-desk");
          if (!desk) return err(404, "not_found", "Desk product not found");
          const base = i.preset
            ? (desk.presets?.find((p) => p.id === i.preset)?.selection ?? {})
            : (desk.defaultSelection ?? {});
          const selection = { ...base, ...(i.selection ?? {}) } as Record<
            string,
            string | string[]
          >;
          const qty = i.qty ?? 1;
          const frame = [selection.frame].flat()[0];
          const lines: Array<Record<string, unknown>> = [
            { productId: "altis-desk", qty, termMonths: 0, selection },
          ];
          if (i.chair)
            lines.push({
              productId: "altis-chair",
              qty,
              termMonths: 0,
              selection: { color: i.chair === "match" ? (frame ?? "black") : i.chair },
            });
          if (i.mat) lines.push({ productId: "altis-desk-mat", qty, termMonths: 0 });
          const r = await call<{ added: Array<{ id: string; productName: string }> }>(
            addOrderLinesBatch,
            { lines },
            { id: i.orderId },
            (b) => ({
              data: { added: b.added.map((l) => ({ lineId: l.id, product: l.productName })) },
            }),
          );
          if (!r.ok) return r;
          const o = await readAs<Order>(rc, "order", i.orderId);
          return ok(
            {
              ...(r.data as object),
              configuration: buildDesk(selection, {
                extras: {
                  chair: i.chair ? (i.chair === "match" ? (frame ?? "black") : i.chair) : null,
                  mat: !!i.mat,
                },
              }).description,
              order: o ? orderView(o) : undefined,
              next: "Review the order for pricing. A bundle discount is not applied; adjust_order_pricing can propose one for the user to confirm.",
            },
            o ? orderCard(o) : undefined,
          );
        },
      ),
    }),

    check_deal_health: tool({
      description:
        "Read only. Preview what one flat discount on every line of a DRAFT order would do: net total, margin, and which approvals it triggers (contract approval, or discount approval first), without changing anything. To actually apply a discount, use adjust_order_pricing.",
      inputSchema: z.strictObject({
        orderId: asId.order,
        discountPercent: z.number().min(0).max(40),
      }),
      execute: guarded(async (i: { orderId: string; discountPercent: number }) => {
        const o = await readAs<Order>(rc, "order", i.orderId);
        if (!o) return err(404, "not_found", "Order not found");
        if (!o.lines.length) return err(409, "no_lines", "The order has no lines yet.");
        const now = currentOutcome(o);
        const next = whatIf(o, Math.round(i.discountPercent * 100));
        if (!next) return err(422, "not_previewable", "A line on this order cannot be previewed.");
        const show = (x: Outcome) => ({
          net: formatMoney(x.netMinor, o.currency),
          margin: x.marginBps === null ? "n/a" : formatBps(x.marginBps),
          approval:
            x.path === "none"
              ? "No approval needed"
              : x.path === "review"
                ? "Contract needs approval before signing"
                : "Discount needs approval first",
        });
        return ok({
          order: o.number,
          current: show(now),
          withDiscount: { percent: i.discountPercent, ...show(next) },
          reasons: next.reasons.slice(0, 4),
          note: "Nothing was changed. To apply it, use adjust_order_pricing, which asks the user to confirm.",
        });
      }),
    }),

    adjust_order_pricing: tool({
      description:
        "Request a negotiated discount (0 to 40 percent, 0 clears it) on the lines of a DRAFT order, optionally only lines whose product name or SKU contains `match`. Shows the effect on the net total first. Never executes by itself: the user must confirm.",
      inputSchema: z.strictObject({
        orderId: asId.order,
        discountPercent: z.number().min(0).max(40),
        match: z.string().trim().min(1).max(40).optional(),
        reason: z.string().trim().max(120).optional(),
      }),
      execute: guarded(
        async (i: {
          orderId: string;
          discountPercent: number;
          match?: string;
          reason?: string;
        }) => {
          const o = await readAs<Order>(rc, "order", i.orderId);
          if (!o) return err(404, "not_found", "Order not found");
          const refused = await refusedFor(["orders.editLinesBatch"], o.id);
          if (refused) return refused;
          try {
            await assertDraft(hc(), o);
          } catch {
            return err(409, "order_locked", "Pricing is locked once the order has a contract.");
          }
          const bps = Math.round(i.discountPercent * 100);
          const plan = planDiscount(o, bps, i.match, i.reason);
          if (!plan.matched.length) return err(404, "no_lines", "No lines on that order match.");
          if (plan.invalid.length)
            return err(422, "invalid_adjustment", "The discount does not apply to some lines.", {
              errors: plan.invalid.slice(0, 5),
            });
          return pendingOutput({
            kind: "adjust_pricing",
            summary: `${i.discountPercent === 0 ? "Clear the discount" : `Apply a ${i.discountPercent}% discount`} on ${o.number}${i.match ? ` (${i.match})` : ""}`,
            facts: describePlan(plan, o),
            args: {
              orderId: o.id,
              discountBps: bps,
              match: i.match,
              reason: i.reason,
            },
          });
        },
      ),
    }),

    arrange_order_lines: tool({
      description:
        "Group, ungroup or reorder the lines of a DRAFT order. Presentation only: prices, totals and approvals do not change. Name lines by lineId, or by a product name or SKU fragment that matches exactly the lines meant. action group: put `lines` together under `group`. ungroup: take `lines` out of their groups. move: put the one line in `lines` at `to` top, bottom, or before/after the line named in `relativeTo`.",
      inputSchema: z.strictObject({
        orderId: asId.order,
        action: z.enum(["group", "ungroup", "move"]),
        lines: z.array(z.string().trim().min(1).max(60)).min(1).max(50),
        group: z.string().trim().min(1).max(40).optional(),
        to: z.enum(["top", "bottom", "before", "after"]).optional(),
        relativeTo: z.string().trim().min(1).max(60).optional(),
      }),
      execute: guarded(
        async (i: {
          orderId: string;
          action: "group" | "ungroup" | "move";
          lines: string[];
          group?: string;
          to?: "top" | "bottom" | "before" | "after";
          relativeTo?: string;
        }) => {
          const o = await readAs<Order>(rc, "order", i.orderId);
          if (!o) return err(404, "not_found", "Order not found");
          const refused = await refusedFor(["orders.arrange"], o.id);
          if (refused) return refused;
          try {
            await assertDraft(hc(), o);
          } catch {
            return err(
              409,
              "order_locked",
              "Lines cannot be rearranged once the order has a contract.",
            );
          }
          const find = (ref: string): { ids: string[] } => {
            const q = ref.toLowerCase();
            const exact = o.lines.filter((l) => l.id === ref);
            if (exact.length) return { ids: exact.map((l) => l.id) };
            return {
              ids: o.lines
                .filter((l) => `${l.productName} ${l.sku}`.toLowerCase().includes(q))
                .map((l) => l.id),
            };
          };
          const picked = new Set<string>();
          for (const ref of i.lines) {
            const m = find(ref);
            if (!m.ids.length)
              return err(404, "no_lines", `No line on that order matches "${ref}".`);
            m.ids.forEach((id) => picked.add(id));
          }
          let plan: Arrangement;
          if (i.action === "group") {
            if (!i.group) return err(422, "invalid_arrangement", "group needs a group name.");
            plan = groupLines(o.lines, picked, clean(i.group));
          } else if (i.action === "ungroup") {
            plan = ungroupLines(o.lines, picked);
          } else {
            if (picked.size !== 1)
              return err(422, "invalid_arrangement", "move takes exactly one line.");
            const id = [...picked][0]!;
            if (i.to === "top") plan = moveLine(o.lines, id, o.lines[0]!.id, "before");
            else if (i.to === "bottom") plan = moveLine(o.lines, id, null, "after");
            else if (i.to === "before" || i.to === "after") {
              if (!i.relativeTo)
                return err(422, "invalid_arrangement", "before and after need relativeTo.");
              const t = find(i.relativeTo).ids;
              if (t.length !== 1)
                return err(
                  422,
                  "invalid_arrangement",
                  `relativeTo must match exactly one line ("${i.relativeTo}" matches ${t.length}).`,
                );
              if (t[0] === id)
                return err(422, "invalid_arrangement", "A line cannot move relative to itself.");
              plan = moveLine(o.lines, id, t[0]!, i.to);
            } else return err(422, "invalid_arrangement", "move needs `to`.");
          }
          return call<{ rev: number; order: string[]; groups: Record<string, string> }>(
            arrangeOrderLines,
            // The plan is built from this read: if the order moves on first, refuse rather than undo.
            { order: plan.order, groups: plan.groups, rev: o.rev },
            { id: o.id },
            (r) => {
              const byId = new Map(o.lines.map((l) => [l.id, l]));
              return {
                data: {
                  orderId: o.id,
                  lines: r.order.map((id) => ({
                    lineId: id,
                    product: byId.get(id)?.productName,
                    group: r.groups[id] ?? null,
                  })),
                  note: "Order and groups only; no prices changed.",
                },
              };
            },
          );
        },
      ),
    }),

    get_order: tool({
      description:
        "Read one order by id (ord_xxxxxxxx) or number (ORD-0004): every line with its stored quantity, term and net price, and the stored price trace (each pricing step, whether it applied and why). Use this to explain an existing line or price. Pass lineId or product to focus on one line of a large order. Read-only.",
      inputSchema: z.strictObject({
        order: z
          .string()
          .regex(/^(ord_[a-z0-9]{8}|ORD-\d{4,6})$/i, "Expected ord_xxxxxxxx or ORD-0001"),
        lineId: z
          .string()
          .regex(/^[a-z]{3}_[a-z0-9]{8}$/)
          .optional(),
        product: z.string().trim().min(1).max(60).optional(),
      }),
      execute: guarded(async (i: { order: string; lineId?: string; product?: string }) => {
        let orderId = i.order.toLowerCase();
        if (!orderId.startsWith("ord_")) {
          // A visible order number: find its id through the same list handler the UI uses.
          const r = await runEndpointAll(rc, listOrders);
          if (isError(r)) return err(r.status, "lookup_failed", "Could not look up that order.");
          const found = (r.body as { data: OrderSummary[] }).data.find(
            (o) => o.number.toLowerCase() === i.order.toLowerCase(),
          );
          if (!found) return err(404, "not_found", "No order with that number");
          orderId = found.id;
        }
        return call<Order>(getOrder, undefined, { id: orderId }, (o) => {
          const card = orderCard(o);
          // Everything the model receives (data, card and wrapper) stays under the tool-result cap.
          const overhead = JSON.stringify({ ok: true, status: 200, card, data: null }).length;
          return {
            data: orderDetailView(o, {
              lineId: i.lineId,
              product: i.product,
              budget: CHAT.maxToolOutputChars - overhead,
            }),
            card,
          };
        });
      }),
    }),
  };
}
