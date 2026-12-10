"use client";

import { useEffect, useState } from "react";
import { lineDiscountBps } from "@/lib/pricing/discount";
import { TraceTable } from "@/components/q2c/trace-table";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { RampEditor, rampDraftInvalid, type RampDraft } from "@/components/q2c/ramp-editor";
import { Field, Input, Select } from "@/components/ui/field";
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
import { defaultRampBps } from "@/lib/pricing/periods";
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
  const startPeriod = line.adjust?.rampPeriod ?? "yearly";
  const [ramp, setRamp] = useState<RampDraft>(() => {
    const base = defaultRampBps(rampYears, line.termMonths, startPeriod);
    return {
      period: startPeriod,
      share: base.map((b, i) => fromBps(line.adjust?.rampBps?.[i] ?? b)),
      discount: base.map((_, i) => fromBps(line.adjust?.periodDiscountBps?.[i]) || ""),
    };
  });
  const [billing, setBilling] = useState<"annual" | "quarterly">(line.adjust?.billing ?? "annual");
  const [preview, setPreview] = useState<PricedLine | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const adjust: PriceAdjust = {};
  if (discount.trim() && toBps(discount) > 0) adjust.discountBps = toBps(discount);
  if (adjust.discountBps && reason.trim()) adjust.discountReason = reason.trim();
  if (hasUplift && uplift.trim() && toBps(uplift) !== product!.uplift!.annualBps)
    adjust.upliftAnnualBps = toBps(uplift);
  if (rampYears.length) {
    const base = defaultRampBps(rampYears, line.termMonths, ramp.period);
    if (ramp.period !== "yearly") adjust.rampPeriod = ramp.period;
    if (ramp.period !== "yearly" || ramp.share.some((r, i) => toBps(r) !== base[i]))
      adjust.rampBps = ramp.share.map(toBps);
    if (ramp.discount.some((d) => toBps(d || "0") > 0))
      adjust.periodDiscountBps = ramp.discount.map((d) => toBps(d || "0"));
  }
  if (billing === "quarterly" && product?.billing === "annual") adjust.billing = "quarterly";
  const key = JSON.stringify(adjust);

  const bad =
    (adjust.discountBps !== undefined && adjust.discountBps > MAX_MANUAL_DISCOUNT_BPS) ||
    (adjust.upliftAnnualBps !== undefined && adjust.upliftAnnualBps > MAX_UPLIFT_BPS) ||
    Number.isNaN(toBps(discount || "0")) ||
    (rampYears.length > 0 && rampDraftInvalid(ramp));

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

  const needsApproval = lineDiscountBps(adjust, preview) > APPROVAL_DISCOUNT_BPS;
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
        {product?.billing === "annual" ? (
          <Field
            id="lp-billing"
            label="Billing"
            hint="How this line is invoiced. It does not change the price."
          >
            {(p) => (
              <Select
                {...p}
                value={billing}
                onChange={(e) => setBilling(e.target.value as "annual" | "quarterly")}
              >
                <option value="annual">Annual, in advance</option>
                <option value="quarterly">Quarterly</option>
              </Select>
            )}
          </Field>
        ) : null}
        {rampYears.length ? (
          <RampEditor
            dimension={product!.ramp!.dimension}
            termMonths={line.termMonths}
            draft={ramp}
            idPrefix="lp-ramp"
            onPeriod={(period) => {
              const base = defaultRampBps(rampYears, line.termMonths, period);
              setRamp({
                period,
                share: base.map((b) => fromBps(b)),
                discount: base.map(() => ""),
              });
            }}
            onChange={setRamp}
          />
        ) : null}
        {bad ? (
          <p role="alert" className="text-sm text-danger">
            Check the values: discount 0 to {MAX_MANUAL_DISCOUNT_BPS / 100}%, uplift 0 to{" "}
            {MAX_UPLIFT_BPS / 100}%, ramp share 0 to 100%, period discounts 0 to{" "}
            {MAX_MANUAL_DISCOUNT_BPS / 100}%.
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
        {/* Always in the page, so a screen reader hears the new total each time the preview updates. */}
        <p role="status" aria-live="polite" className="sr-only" data-testid="pricing-announce">
          {preview && !bad
            ? `New net total ${formatMoney(preview.netTotalMinor, order.currency)}`
            : ""}
        </p>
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
            <div className="mt-3 relative overflow-x-auto">
              <TraceTable steps={preview.steps} currency={order.currency} showMargin={showMargin} />
            </div>
            {preview.invoices && preview.invoices.length > 1 ? (
              <details className="mt-3" data-testid="invoice-schedule">
                <summary className="cursor-pointer text-sm text-link underline">
                  Billing schedule ({preview.invoices.length} invoices)
                </summary>
                <ul className="mt-2 grid max-h-40 gap-1 overflow-auto text-sm">
                  {preview.invoices.map((i) => (
                    <li key={i.label + i.month} className="flex justify-between gap-4">
                      <span>{i.label}</span>
                      <span className="tabular-nums">
                        {formatMoney(i.amountMinor, order.currency)}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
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
