"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { StatusChip, type Tone } from "@/components/ui/status-chip";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import { formatBps, formatMoney } from "@/lib/money";
import {
  APPROVAL_COMMENT_MAX,
  APPROVAL_LABEL,
  approvalLines,
  approvalState,
  deepestDiscountBps,
  type ApprovalState,
} from "@/lib/orders/approval";
import type { Order } from "@/lib/orders/types";

/** Names the period when the deepest discount comes from a per-period (ramp) discount. */
function periodNote(l: Order["lines"][number]): string {
  const per = l.adjust?.periodDiscountBps;
  if (!per?.length) return "";
  const max = deepestDiscountBps(l);
  if ((l.adjust?.discountBps ?? 0) >= max) return "";
  const unit = { yearly: "year", quarterly: "quarter", monthly: "month" }[
    l.adjust?.rampPeriod ?? "yearly"
  ];
  return ` in ${unit} ${per.indexOf(max) + 1}`;
}

const TONE: Record<ApprovalState, Tone> = {
  not_required: "neutral",
  required: "warning",
  pending: "warning",
  approved: "success",
  rejected: "danger",
};

/** Discount approval for a draft order: request, then decide. One visitor plays both roles. */
export function ApprovalCard({ order, onChange }: { order: Order; onChange: (o: Order) => void }) {
  const state = approvalState(order);
  const lines = approvalLines(order);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const locked = order.status !== "draft" || !!order.contractId;
  if (state === "not_required" && !(order.approvals?.length ?? 0)) return null;

  async function act(action: "request" | "approve" | "reject") {
    setBusy(true);
    setError(null);
    try {
      const o = await apiFetch<Order>(`/api/v1/orders/${order.id}/approval`, {
        method: "POST",
        body: { action, ...(comment.trim() ? { comment: comment.trim() } : {}) },
      });
      onChange(o);
      setComment("");
    } catch (e) {
      setError(e instanceof ApiClientError ? e.message : "Could not update the approval");
    } finally {
      setBusy(false);
    }
  }

  const history = [...(order.approvals ?? [])].reverse().slice(0, 4);
  return (
    <section
      aria-labelledby="approval-h"
      data-testid="approval-card"
      className="rounded-2xl border border-border bg-card p-5"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 id="approval-h" className="text-lg font-semibold">
          Discount approval
        </h2>
        <StatusChip status={APPROVAL_LABEL[state]} tone={TONE[state]} />
      </div>
      {lines.length ? (
        <ul className="mt-3 grid gap-1 text-sm">
          {lines.slice(0, 5).map((l) => (
            <li key={l.id} className="flex justify-between gap-3">
              <span className="min-w-0 truncate">{l.productName}</span>
              <span className="shrink-0 tabular-nums">
                {formatBps(deepestDiscountBps(l))} off{periodNote(l)},{" "}
                {formatMoney(l.pricing.netTotalMinor, order.currency)}
              </span>
            </li>
          ))}
          {lines.length > 5 ? (
            <li className="text-xs text-muted-foreground">and {lines.length - 5} more lines</li>
          ) : null}
        </ul>
      ) : null}
      <p className="mt-3 text-xs text-muted-foreground">
        {state === "required"
          ? "A contract cannot be generated until these discounts are approved."
          : state === "pending"
            ? "In this demo you play the approver too."
            : state === "rejected"
              ? "Change the discounts or request approval again."
              : state === "approved"
                ? "Approved for the current prices. Changing them asks again."
                : "No discount is over the limit now."}
      </p>
      {!locked && (state === "required" || state === "rejected" || state === "pending") ? (
        <div className="mt-3 grid gap-2">
          <label className="grid gap-1 text-sm">
            <span>Comment (optional)</span>
            <input
              value={comment}
              maxLength={APPROVAL_COMMENT_MAX}
              onChange={(e) => setComment(e.target.value)}
              className="h-9 rounded-lg border border-border bg-card px-3 text-sm"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            {state === "pending" ? (
              <>
                <Button size="sm" onClick={() => void act("approve")} disabled={busy}>
                  Approve
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void act("reject")}
                  disabled={busy}
                >
                  Reject
                </Button>
              </>
            ) : (
              <Button size="sm" onClick={() => void act("request")} disabled={busy}>
                Request approval
              </Button>
            )}
          </div>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      ) : null}
      {history.length ? (
        <ol className="mt-4 grid gap-1 border-t border-border pt-3 text-xs text-muted-foreground">
          {history.map((h) => (
            <li key={h.at + h.action}>
              {h.action === "requested"
                ? "Requested"
                : h.action === "approved"
                  ? "Approved"
                  : "Rejected"}{" "}
              by {h.actor}, {h.at.slice(0, 16).replace("T", " ")}
              {h.comment ? `: ${h.comment}` : ""}
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}
