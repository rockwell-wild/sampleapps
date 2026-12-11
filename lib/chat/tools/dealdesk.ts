import "server-only";
import { tool } from "ai";
import { z } from "zod";
import { getRequest } from "@/lib/dealdesk/store";
import type { Order } from "@/lib/orders/types";
import { readAs } from "../read";
import { CHAT_BUILD_QUOTE, SHARED_TOOLS } from "@/lib/dealdesk/tool-core";
import { chatTool } from "./core";
import { targetDiscountCard } from "./discount-card";
import { type Kit, asId } from "./kit";

const dealRequestRef = {
  requestId: z.string().regex(/^dr_[a-z0-9]{8}$/, "Expected a deal request id like dr_xxxxxxxx"),
  version: z.number().int().min(1).max(1000),
};

/**
 * Deal desk: a draft quote from a reviewed deal request, a target total turned into a confirmed discount,
 * and the stored price trace of a line. The request is named by id and version; the email never reaches
 * the model, and no input carries a price except the customer's own target, read from the stored request.
 */
export function dealdeskTools(k: Kit) {
  const { rc, err, guarded } = k;
  return {
    build_quote_from_request: chatTool(k, CHAT_BUILD_QUOTE),

    propose_target_discount: tool({
      description:
        "When a deal request asks for a target total: code finds the smallest flat discount whose engine price reaches it, verifies it by pricing again, and shows the visitor the same confirmation card as adjust_order_pricing. The target comes from the stored request, never from you.",
      inputSchema: z.strictObject({ orderId: asId.order, ...dealRequestRef }),
      execute: guarded(async (i: { orderId: string; requestId: string; version: number }) => {
        const found = await getRequest(rc.store, rc.sid, i.requestId, i.version);
        if (!found.ok)
          return err(found.code === "not_found" ? 404 : 409, found.code, found.message);
        const ask = found.rec.request.discountAsk;
        if (ask.kind !== "target_total")
          return err(422, "no_target", "That deal request does not ask for a target total.");
        const o = await readAs<Order>(rc, "order", i.orderId);
        if (!o) return err(404, "not_found", "Order not found");
        return targetDiscountCard(k, o, ask.targetTotal);
      }),
    }),

    explain_line_price: chatTool(k, SHARED_TOOLS.explain_line_price),
  };
}
