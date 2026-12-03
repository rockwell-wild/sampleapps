"use client";

import { useEffect, useState } from "react";
import { TraceTable } from "@/components/q2c/trace-table";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/field";
import { apiFetch } from "@/lib/api/client";
import { getProduct } from "@/lib/catalog";
import { formatBps, formatMoney } from "@/lib/money";
import type { Order, OrderLine } from "@/lib/orders/types";
import {
  APPROVAL_DISCOUNT_BPS,
  MAX_MANUAL_DISCOUNT_BPS,
  MAX_UPLIFT_BPS,
  type PriceAdjust,
  type PricedLine,
} from "@/lib/pricing/types";
import { useQtcUi } from "@/lib/q2c/store";

const toBps = (v: string) => Math.round(Number(v) * 100);
const fromBps = (b: number | undefined) => (b === undefined ? "" : String(b / 100));

/** Edit the deal terms on one order line: negotiated discount, renewal uplift, ramp. Previews the real price before saving. */
export function LinePricingDialog({
  order,
  line,
  open,
  onClose,
  onSaved,
}: {
  order: Order;
  line: OrderLine;
  open: boolean;
  onClose: () => void;
  onSaved: (o: Order) => void;
}) {
  const product = getProduct(line.productId);
  const rampYears = product?.ramp?.years ?? [];
  const hasUplift = Boolean(product?.uplift) && line.termMonths >= 24;
  const showMargin = useQtcUi((s) => s.showMargin);
  const [discount, setDiscount] = useState(fromBps(line.adjust?.discountBps));
  const [reason, setReason] = useState(line.adjust?.discountReason ?? "");
  const [uplift, setUplift] = useState(
    fromBps(line.adjust?.upliftAnnualBps ?? product?.uplift?.annualBps),
  );
  const [ramp, setRamp] = useState<string[]>(
    rampYears.map((y, i) => fromBps(line.adjust?.rampBps?.[i] ?? y.bps)),
  );
  const [preview, setPreview] = useState<PricedLine | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const adjust: PriceAdjust = {};
  if (discount.trim() && toBps(discount) > 0) adjust.discountBps = toBps(discount);
  if (adjust.discountBps && reason.trim()) adjust.discountReason = reason.trim();
  if (hasUplift && uplift.trim() && toBps(uplift) !== product!.uplift!.annualBps)
    adjust.upliftAnnualBps = toBps(uplift);
  if (rampYears.length && ramp.some((r, i) => toBps(r) !== rampYears[i]!.bps))
    adjust.rampBps = ramp.map(toBps);
  const key = JSON.stringify(adjust);

  const bad =
    (adjust.discountBps !== undefined && adjust.discountBps > MAX_MANUAL_DISCOUNT_BPS) ||
    (adjust.upliftAnnualBps !== undefined && adjust.upliftAnnualBps > MAX_UPLIFT_BPS) ||
    Number.isNaN(toBps(discount || "0")) ||
    ramp.some((r) => !Number.isFinite(toBps(r)) || toBps(r) < 0 || toBps(r) > 10_000);

  useEffect(() => {
    if (!open || bad) return;
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      apiFetch<PricedLine>("/api/v1/pricing/quote", {
        method: "POST",
        signal: ctrl.signal,
        body: {
          productId: line.productId,
          qty: line.qty,
          termMonths: line.termMonths,
          selection: line.selection,
          customerType: line.customerType,
          currency: order.currency,
          asOf: line.asOf,
          adjust: JSON.parse(key) as PriceAdjust,
        },
      })
        .then((p) => {
          setPreview(p);
          setError(null);
        })
        .catch(
          (e) =>
            !ctrl.signal.aborted && setError(e instanceof Error ? e.message : "Preview failed"),
        );
    }, 200);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [open, bad, key, line, order.currency]);

  async function save() {
    setSaving(true);
    try {
      onSaved(
        await apiFetch<Order>(`/api/v1/orders/${order.id}/lines/${line.id}`, {
          method: "PATCH",
          body: adjust,
        }),
      );
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save pricing");
    } finally {
      setSaving(false);
    }
  }

  const needsApproval = (adjust.discountBps ?? 0) > APPROVAL_DISCOUNT_BPS;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Pricing: ${line.productName}`}
      className="w-[min(94vw,46rem)]"
    >
      <div className="flex flex-col gap-5">
        <p className="text-sm text-muted-foreground">
          Catalog rules set the starting price. Change the deal terms below; the price is
          recalculated on the server and every step stays in the trace.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            id="lp-discount"
            label="Negotiated discount (%)"
            hint={`Up to ${MAX_MANUAL_DISCOUNT_BPS / 100}%. Above ${APPROVAL_DISCOUNT_BPS / 100}% needs approval.`}
          >
            {(p) => (
              <Input
                {...p}
                inputMode="decimal"
                value={discount}
                onChange={(e) => setDiscount(e.target.value)}
              />
            )}
          </Field>
          <Field id="lp-reason" label="Reason" hint="Shown in the price trace.">
            {(p) => (
              <Input
                {...p}
                maxLength={120}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </Field>
          {hasUplift ? (
            <Field
              id="lp-uplift"
              label="Annual renewal uplift (%)"
              hint={`Catalog default ${product!.uplift!.annualBps / 100}%. Cap of ${product!.uplift!.capBps / 100}% over year 1 still applies.`}
            >
              {(p) => (
                <Input
                  {...p}
                  inputMode="decimal"
                  value={uplift}
                  onChange={(e) => setUplift(e.target.value)}
                />
              )}
            </Field>
          ) : null}
        </div>
        {rampYears.length ? (
          <fieldset>
            <legend className="mb-2 text-sm font-medium">
              Ramp: share of{" "}
              {product!.ramp!.dimension === "quantity" ? "committed quantity" : "unit price"} by
              year (%)
            </legend>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {rampYears.map((y, i) => (
                <Field key={y.year} id={`lp-ramp-${y.year}`} label={`Year ${y.year}`}>
                  {(p) => (
                    <Input
                      {...p}
                      inputMode="decimal"
                      value={ramp[i]}
                      onChange={(e) =>
                        setRamp((r) => r.map((v, j) => (j === i ? e.target.value : v)))
                      }
                    />
                  )}
                </Field>
              ))}
            </div>
          </fieldset>
        ) : null}
        {bad ? (
          <p role="alert" className="text-sm text-danger">
            Check the values: discount 0 to {MAX_MANUAL_DISCOUNT_BPS / 100}%, uplift 0 to{" "}
            {MAX_UPLIFT_BPS / 100}%, ramp 0 to 100%.
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
        {preview && !bad ? (
          <div data-testid="pricing-preview" className="rounded-2xl bg-muted p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-sm text-muted-foreground">New net total</p>
              <p className="text-xl font-bold tabular-nums">
                {formatMoney(preview.netTotalMinor, order.currency)}
              </p>
            </div>
            <p className="text-xs text-muted-foreground">
              Was {formatMoney(line.pricing.netTotalMinor, order.currency)}
              {showMargin ? `. Margin ${formatBps(preview.marginBps)}` : ""}
            </p>
            {preview.warnings.map((w) => (
              <p key={w} role="status" className="mt-2 text-sm text-[var(--warning)]">
                {w}
              </p>
            ))}
            <div className="mt-3 overflow-x-auto">
              <TraceTable steps={preview.steps} currency={order.currency} showMargin={showMargin} />
            </div>
          </div>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={bad || saving || !preview}>
            {needsApproval ? "Save, needs approval" : "Save pricing"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
