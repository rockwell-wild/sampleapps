"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api/client";
import { currentOutcome, THRESHOLDS, whatIf, type Outcome } from "@/lib/orders/deal-health";
import { deepestDiscountBps } from "@/lib/orders/approval";
import { formatBps, formatMoney } from "@/lib/money";
import type { Order } from "@/lib/orders/types";
import { cn } from "@/lib/utils";

const PATH_LABEL: Record<Outcome["path"], string> = {
  none: "No approval needed",
  review: "Contract needs approval before signing",
  approval: "Discount needs approval first",
};

const MAX_BPS = 4000;

/**
 * Policy made visible: slide a flat discount across every line and see, before saving, what it does to
 * margin and which approvals it triggers. Uses the same pricing engine and approval rules as the server.
 */
export function DealHealth({
  order,
  showMargin,
  onApplied,
}: {
  order: Order;
  showMargin: boolean;
  onApplied: (o: Order) => void;
}) {
  const now = useMemo(() => currentOutcome(order), [order]);
  const start = Math.min(MAX_BPS, Math.max(0, ...order.lines.map(deepestDiscountBps)));
  const [bps, setBps] = useState(start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const preview = useMemo(() => whatIf(order, bps), [order, bps]);

  if (order.status !== "draft" || order.contractId || order.lines.length === 0) return null;

  async function apply() {
    setBusy(true);
    setError(null);
    try {
      const edits = order.lines.map((l) => {
        const { discountBps: _d, discountReason: _r, ...rest } = l.adjust ?? {};
        void _d;
        void _r;
        const adjust =
          bps > 0
            ? { ...rest, discountBps: bps, discountReason: "Deal desk" }
            : Object.keys(rest).length
              ? rest
              : null;
        return { lineId: l.id, adjust };
      });
      await apiFetch(`/api/v1/orders/${order.id}/lines`, { method: "PATCH", body: { edits } });
      onApplied(await apiFetch<Order>(`/api/v1/orders/${order.id}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not apply the discount");
    } finally {
      setBusy(false);
    }
  }

  const pct = (v: number) => `${(v / MAX_BPS) * 100}%`;
  const changed = preview && bps !== start;
  return (
    <section
      aria-labelledby="health-h"
      className="rounded-2xl border border-border bg-card p-5"
      data-testid="deal-health"
    >
      <h2 id="health-h" className="text-lg font-semibold">
        Deal health
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Try one discount on every line. Nothing changes until you apply it.
      </p>

      <div className="mt-4">
        <label htmlFor="health-range" className="flex items-baseline justify-between text-sm">
          <span className="font-medium">Discount on every line</span>
          <output className="tabular-nums" data-testid="health-bps">
            {formatBps(bps)}
          </output>
        </label>
        <div className="relative mt-2">
          <input
            id="health-range"
            type="range"
            min={0}
            max={MAX_BPS}
            step={100}
            value={bps}
            onChange={(e) => setBps(Number(e.target.value))}
            className="h-6 w-full accent-[var(--primary)]"
          />
          {[THRESHOLDS.reviewBps, THRESHOLDS.approvalBps].map((t) => (
            <span
              key={t}
              aria-hidden
              className="pointer-events-none absolute top-6 -translate-x-1/2 text-[10px] text-muted-foreground"
              style={{ left: pct(t) }}
            >
              |<br />
              {t / 100}%
            </span>
          ))}
        </div>
        <p className="mt-6 text-xs text-muted-foreground">
          Marks: {THRESHOLDS.reviewBps / 100}% sends the contract for approval, above{" "}
          {THRESHOLDS.approvalBps / 100}% the discount needs approval first.
        </p>
      </div>

      {preview ? (
        <div
          className="mt-3 grid gap-2 rounded-xl bg-muted p-4 text-sm"
          data-testid="health-result"
          data-path={preview.path}
        >
          <Row
            label="Net total"
            now={formatMoney(now.netMinor, order.currency)}
            next={formatMoney(preview.netMinor, order.currency)}
            show={!!changed}
          />
          {showMargin ? (
            <Row
              label="Margin"
              now={now.marginBps === null ? "n/a" : formatBps(now.marginBps)}
              next={preview.marginBps === null ? "n/a" : formatBps(preview.marginBps)}
              show={!!changed}
              warn={preview.marginBps !== null && preview.marginBps < 0}
            />
          ) : null}
          <p
            className={cn(
              "font-medium",
              preview.path === "approval" && "text-danger",
              preview.path === "review" && "text-foreground",
              preview.path === "none" && "text-success",
            )}
            data-testid="health-path"
          >
            {PATH_LABEL[preview.path]}
          </p>
          {preview.reasons.length ? (
            <ul className="list-disc pl-5 text-xs text-muted-foreground">
              {preview.reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">
          This order has a line that cannot be previewed here.
        </p>
      )}

      {error ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="mt-3 flex gap-2">
        <Button size="sm" onClick={apply} disabled={busy || !changed}>
          {busy ? "Applying…" : "Apply to all lines"}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setBps(start)} disabled={!changed}>
          Reset
        </Button>
      </div>
    </section>
  );
}

function Row({
  label,
  now,
  next,
  show,
  warn,
}: {
  label: string;
  now: string;
  next: string;
  show: boolean;
  warn?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <span>{label}</span>
      <span className={cn("tabular-nums", warn && "text-danger")}>
        {show ? (
          <>
            <span className="text-muted-foreground line-through">{now}</span>{" "}
            <strong>{next}</strong>
          </>
        ) : (
          <strong>{now}</strong>
        )}
      </span>
    </div>
  );
}
