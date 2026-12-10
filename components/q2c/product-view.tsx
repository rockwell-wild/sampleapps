"use client";

import type { OrderSummary } from "@/lib/orders/summary";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useMemo, useState } from "react";
import { AlertTriangle, ArrowRight, ShoppingCart } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { ConfigPanel } from "@/components/q2c/config-panel";
import { DeskViewer } from "@/components/q2c/desk/desk-viewer";
import { WorkspaceBundle } from "@/components/q2c/desk/workspace-bundle";
import { ScheduleTable, TraceTable } from "@/components/q2c/trace-table";
import { ProductArt } from "@/components/q2c/product-art";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { ApiClientError, apiFetch, apiFetchAll } from "@/lib/api/client";
import { isOrderOpen } from "@/lib/orders/lock";
import { loadContractRefs } from "@/components/q2c/order-contracts";
import { getProduct, localizeProduct } from "@/lib/catalog";
import type { Sample } from "@/lib/catalog/types";
import type { Currency } from "@/lib/money";
import { formatBps, formatMoney, mulDiv } from "@/lib/money";
import type { Order } from "@/lib/orders/types";
import { priceLine } from "@/lib/pricing";
import { useCurrentAccount } from "@/lib/q2c/use-account";
import { useQtcUi } from "@/lib/q2c/store";
import { cn } from "@/lib/utils";
import { OrderRail } from "@/components/q2c/order-rail";
import { useGuideProps } from "@/components/q2c/guide-cue";
import { evaluate } from "@/lib/rules/evaluate";
import type { Selection } from "@/lib/rules";
import { listOf } from "@/lib/pricing/list";

const WaterfallChart = dynamic(
  () => import("@/components/q2c/charts").then((m) => m.WaterfallChart),
  {
    ssr: false,
    loading: () => <p className="text-sm text-muted-foreground">Loading chart…</p>,
  },
);
const ScheduleChart = dynamic(
  () => import("@/components/q2c/charts").then((m) => m.ScheduleChart),
  {
    ssr: false,
    loading: () => <p className="text-sm text-muted-foreground">Loading chart…</p>,
  },
);

const today = () => new Date().toISOString().slice(0, 10);

/** Same choice means same value, ignoring order in a multi-select and "nothing" spelled different ways. */
const norm = (v: string | string[] | undefined) =>
  (Array.isArray(v) ? [...v] : v === undefined ? [] : [v])
    .filter((x) => x !== "none")
    .sort()
    .join(",");
const sameBuild = (preset: Selection, current: Selection) =>
  Object.keys(preset).every((k) => norm(preset[k]) === norm(current[k]));

/** Every priced part of the build, in order, so you can see what each choice adds. */
function Itemized({
  steps,
  currency,
}: {
  steps: import("@/lib/pricing/types").TraceStep[];
  currency: Currency;
}) {
  const rows = steps.filter((s) => s.applied && s.kind !== "net" && s.kind !== "rebate");
  if (rows.length < 2) return null;
  return (
    <section
      aria-labelledby="itemized-h"
      className="mt-4 border-t border-border pt-3"
      data-testid="itemized"
    >
      <h3 id="itemized-h" className="text-sm font-semibold">
        Itemized
      </h3>
      <ul className="mt-2 grid gap-1.5 text-sm">
        {rows.map((s) => (
          <li key={s.id} className="flex items-baseline justify-between gap-3">
            <span className="min-w-0">
              {s.label}
              {s.kind === "list" || s.kind === "adder" ? (
                <span className="block text-xs text-muted-foreground">{s.reason}</span>
              ) : null}
            </span>
            <span className="shrink-0 tabular-nums">
              {s.kind === "list"
                ? formatMoney(s.runningMinor, currency)
                : `${s.deltaMinor < 0 ? "-" : "+"}${formatMoney(Math.abs(s.deltaMinor), currency)}`}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ProductView({
  productId,
  initialBuild,
  orderId,
}: {
  productId: string;
  initialBuild?: string;
  orderId?: string;
}) {
  const base = getProduct(productId);
  const { account } = useCurrentAccount();
  const showMargin = useQtcUi((s) => s.showMargin);
  const setShowMargin = useQtcUi((s) => s.setShowMargin);

  const [qtyText, setQtyText] = useState(String(base?.defaultQty ?? 1));
  const [term, setTerm] = useState(base?.defaultTermMonths ?? 0);
  const startBuild = base?.presets?.find((p) => p.id === initialBuild);
  const [selection, setSelection] = useState<Selection>(
    startBuild?.selection ?? base?.defaultSelection ?? {},
  );
  const [lastBuild, setLastBuild] = useState<string | null>(startBuild?.id ?? null);
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState<{
    kind: "ok" | "error";
    text: string;
    href?: string;
    number?: string;
  } | null>(null);
  const guideProps = useGuideProps(true);
  const [adds, setAdds] = useState(0);
  const [deskExtras, setDeskExtras] = useState<{ chair: string | null; mat: boolean }>({
    chair: null,
    mat: false,
  });

  const currency = account?.currency ?? "USD";
  const customerType = account?.customerType ?? "existing";
  const product = useMemo(() => (base ? localizeProduct(base, currency) : null), [base, currency]);
  const qty = Number(qtyText);
  const qtyValid = qtyText.trim() !== "" && Number.isInteger(qty);

  const evaluation = useMemo(
    () => (product?.config ? evaluate(product.config, selection, qtyValid ? qty : 0) : null),
    [product, selection, qty, qtyValid],
  );
  const result = useMemo(
    () =>
      product && qtyValid
        ? priceLine(product, currency, {
            qty,
            termMonths: term,
            selection,
            customerType,
            asOf: today(),
          })
        : null,
    [product, currency, qty, qtyValid, term, selection, customerType],
  );

  if (!base || !product) {
    return (
      <>
        <Breadcrumbs
          items={[
            { label: "Quote-to-Cash" },
            { label: "Catalog", href: "/quote-to-cash/catalog" },
            { label: "Not found" },
          ]}
        />
        <h1 className="text-2xl font-semibold tracking-tight">Product not found</h1>
        <p className="mt-2">
          <Link className="text-link underline" href="/quote-to-cash/catalog">
            Back to the catalog
          </Link>
        </p>
      </>
    );
  }

  const annual = product.billing === "annual";

  function loadSample(s: Sample) {
    setQtyText(String(s.input.qty));
    setTerm(s.input.termMonths);
    setSelection(s.input.selection ?? product?.defaultSelection ?? {});
    setMessage(null);
  }

  async function addToOrder() {
    if (!account || !result?.ok) return;
    setAdding(true);
    setMessage(null);
    try {
      // Came from an order: add to that one. Otherwise the latest draft for the account.
      let order: Pick<Order, "id"> | undefined;
      if (orderId) order = await apiFetch<Order>(`/api/v1/orders/${orderId}`);
      else {
        const [{ data: orders }, contracts] = await Promise.all([
          apiFetchAll<OrderSummary>("/api/v1/orders"),
          loadContractRefs(),
        ]);
        order = [...orders]
          .reverse()
          .find((o) => o.accountId === account.id && isOrderOpen(o, contracts));
      }
      order ??= await apiFetch<Order>("/api/v1/orders", {
        method: "POST",
        body: { accountId: account.id },
      });
      const updated = await apiFetch<Order>(`/api/v1/orders/${order.id}/lines`, {
        method: "POST",
        body: {
          productId: product!.id,
          qty,
          termMonths: annual ? term : 0,
          selection: product!.config ? selection : undefined,
        },
      });
      setAdds((n) => n + 1);
      setMessage({
        kind: "ok",
        text: `Added to ${updated.number} (${updated.lines.length} line${updated.lines.length === 1 ? "" : "s"}).`,
        href: `/quote-to-cash/orders/${updated.id}`,
        number: updated.number,
      });
    } catch (e) {
      const text =
        e instanceof ApiClientError && e.status === 429
          ? "Too many requests. Please wait a moment."
          : e instanceof Error
            ? e.message
            : "Could not add to order";
      setMessage({ kind: "error", text });
    } finally {
      setAdding(false);
    }
  }

  const ok = result?.ok ? result : null;
  const errors = result && !result.ok ? result.errors : [];
  const unitNet = ok && ok.qty > 0 ? mulDiv(ok.netTotalMinor, 1, ok.qty) : 0;

  return (
    <>
      {orderId ? <OrderRail orderId={orderId} refreshKey={adds} /> : null}
      <Breadcrumbs
        items={[
          { label: "Quote-to-Cash" },
          { label: "Catalog", href: `/quote-to-cash/catalog${orderId ? `?order=${orderId}` : ""}` },
          { label: product.name },
        ]}
      />
      <div className="flex flex-wrap items-center gap-6">
        <ProductArt
          productId={product.id}
          category={product.category}
          className="aspect-[16/10] w-full max-w-60 shrink-0 rounded-2xl"
        />
        <div className="min-w-0 flex-1 basis-64">
          <h1 className="text-3xl font-semibold">{product.name}</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{product.description}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Badge>{product.category}</Badge>
            <Badge>SKU {product.sku}</Badge>
            <Badge>{currency}</Badge>
          </div>
        </div>
      </div>

      {product.samples?.length && !product.presets?.length ? (
        <section aria-labelledby="samples-h" className="mt-6">
          <h2 id="samples-h" className="text-sm font-semibold">
            Try a sample scenario
          </h2>
          <ul className="mt-2 flex flex-wrap gap-2">
            {product.samples.map((s) => (
              <li key={s.id}>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => loadSample(s)}
                  title={s.description}
                >
                  {s.label}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="mt-6 grid gap-8 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section aria-labelledby="config-h" className="grid content-start gap-6">
          <h2 id="config-h" className="text-lg font-semibold">
            Configure
          </h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              id="qty"
              label={`Quantity (${product.unit}s)`}
              hint={`${product.minQty} to ${product.maxQty}`}
            >
              {(p) => (
                <Input
                  {...p}
                  type="number"
                  inputMode="numeric"
                  min={product.minQty}
                  max={product.maxQty}
                  step={1}
                  value={qtyText}
                  onChange={(e) => setQtyText(e.target.value)}
                />
              )}
            </Field>
            {annual ? (
              <Field
                id="term"
                label="Term"
                hint={product.termOptions?.length === 1 ? "Fixed for this product" : undefined}
              >
                {(p) => (
                  <Select
                    {...p}
                    value={term}
                    onChange={(e) => setTerm(Number(e.target.value))}
                    disabled={product.termOptions?.length === 1}
                  >
                    {(product.termOptions ?? [12, 24, 36]).map((m) => (
                      <option key={m} value={m}>
                        {m} months
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            ) : null}
          </div>

          {product.presets?.length ? (
            <section aria-labelledby="builds-h" data-testid="builds">
              <h3 id="builds-h" className="text-sm font-semibold">
                Start from a build
              </h3>
              <ul className="mt-2 grid gap-2 sm:grid-cols-2">
                {product.presets.map((p) => {
                  const active = sameBuild(p.selection, selection);
                  const unit = priceLine(product, currency, {
                    qty: 1,
                    termMonths: 0,
                    selection: p.selection,
                    customerType,
                    asOf: today(),
                  });
                  return (
                    <li key={p.id}>
                      <button
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          setSelection(p.selection);
                          setLastBuild(p.id);
                          setMessage(null);
                        }}
                        className={cn(
                          "w-full rounded-lg border border-border bg-card p-3 text-left hover:bg-muted",
                          active && "border-primary ring-1 ring-primary",
                        )}
                      >
                        <span className="flex items-baseline justify-between gap-2 text-sm font-medium">
                          {p.label}
                          {unit.ok ? (
                            <span className="text-xs font-normal tabular-nums text-muted-foreground">
                              {formatMoney(unit.netTotalMinor, currency)} each
                            </span>
                          ) : null}
                        </span>
                        <span className="block text-xs text-muted-foreground">{p.description}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <p
                className="mt-2 text-xs text-muted-foreground"
                aria-live="polite"
                data-testid="build-note"
              >
                {(() => {
                  const hit = product.presets.find((p) => sameBuild(p.selection, selection));
                  if (hit) return `${hit.label} build. Change anything below to make it yours.`;
                  const from = product.presets.find((p) => p.id === lastBuild);
                  return from ? `Customized from ${from.label}.` : "Your own build.";
                })()}
              </p>
            </section>
          ) : null}

          {product.viewer === "desk" ? (
            <DeskViewer selection={selection} extras={deskExtras} />
          ) : null}

          {product.config && evaluation ? (
            <ConfigPanel
              model={product.config}
              selection={selection}
              evaluation={evaluation}
              currency={currency}
              unit={product.unit}
              annual={annual}
              onChange={(attr, value) => {
                setSelection((s) => ({ ...s, [attr]: value }));
                setMessage(null);
              }}
            />
          ) : null}

          {product.pairsWith?.length ? (
            <WorkspaceBundle
              product={product}
              selection={selection}
              qty={qtyValid ? qty : 0}
              currency={currency}
              account={account}
              mainValid={!!ok}
              orderId={orderId}
              onPicks={setDeskExtras}
              onAdded={() => setAdds((n) => n + 1)}
            />
          ) : null}

          {!account ? (
            <p className="text-sm text-muted-foreground">
              Prices are in USD for a generic customer.{" "}
              <Link href="/quote-to-cash/accounts" className="text-link underline">
                Open an account
              </Link>{" "}
              to price in an account&apos;s currency and add lines to an order.
            </p>
          ) : null}
        </section>

        <aside aria-labelledby="price-h" className="lg:sticky lg:top-4 lg:self-start">
          <div className="rounded-xl border border-border bg-card p-5">
            <h2 id="price-h" className="text-lg font-semibold">
              Price
            </h2>
            <div aria-live="polite" className="mt-3">
              {ok ? (
                <>
                  <dl className="grid gap-2 text-sm">
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted-foreground">List</dt>
                      <dd className="tabular-nums">{formatMoney(listOf(ok), currency)}</dd>
                    </div>
                    <div className="flex items-baseline justify-between gap-3">
                      <dt className="font-semibold">Net total</dt>
                      <dd className="text-2xl font-bold tabular-nums" data-testid="net-total">
                        {formatMoney(ok.netTotalMinor, currency)}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted-foreground">Net per {product.unit}</dt>
                      <dd className="tabular-nums">{formatMoney(unitNet, currency)}</dd>
                    </div>
                    {ok.rebateMinor > 0 ? (
                      <div className="flex justify-between gap-3">
                        <dt className="text-muted-foreground">Effective net after rebate</dt>
                        <dd className="tabular-nums" data-testid="effective-net">
                          {formatMoney(ok.effectiveNetTotalMinor, currency)}
                        </dd>
                      </div>
                    ) : null}
                    {showMargin ? (
                      <>
                        <div className="flex justify-between gap-3 border-t border-border pt-2">
                          <dt className="text-muted-foreground">Cost</dt>
                          <dd className="tabular-nums">
                            {formatMoney(ok.costTotalMinor, currency)}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-3">
                          <dt className="text-muted-foreground">Margin</dt>
                          <dd className="tabular-nums" data-testid="margin">
                            {formatBps(ok.marginBps)}
                            {ok.rebateMinor > 0
                              ? ` (${formatBps(ok.effectiveMarginBps)} after rebate)`
                              : ""}
                          </dd>
                        </div>
                      </>
                    ) : null}
                  </dl>
                  <Itemized steps={ok.steps} currency={currency} />
                </>
              ) : (
                <div role="status" className="text-sm">
                  <p className="font-medium">
                    {qtyValid ? "This configuration is not valid yet:" : "Enter a quantity."}
                  </p>
                  <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                    {errors.map((e) => (
                      <li key={e}>{e}</li>
                    ))}
                  </ul>
                </div>
              )}
              {ok?.warnings.map((w) => (
                <p key={w} className="mt-3 flex items-start gap-2 text-sm text-warning">
                  <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
                  {w}
                </p>
              ))}
            </div>

            <label
              className="mt-4 flex items-center gap-2 text-xs text-muted-foreground"
              title="Simulates role-based visibility"
            >
              <input
                type="checkbox"
                className="size-3.5"
                checked={showMargin}
                onChange={(e) => setShowMargin(e.target.checked)}
              />
              Show cost and margin
            </label>

            <Button
              className="mt-4 w-full"
              onClick={addToOrder}
              disabled={!ok || !account || adding}
            >
              <ShoppingCart aria-hidden className="size-4" />
              {adding ? "Adding…" : "Add to order"}
            </Button>
            {!account ? (
              <p className="mt-2 text-xs text-muted-foreground">
                An account is needed to add lines to an order.
              </p>
            ) : null}
            <div aria-live="polite" className="mt-3 min-h-5 text-sm">
              {message && !message.href ? (
                <p
                  role={message.kind === "error" ? "alert" : "status"}
                  className={message.kind === "error" ? "text-danger" : "text-success"}
                >
                  {message.text}
                </p>
              ) : null}
              {message?.href ? (
                <div
                  role="status"
                  data-testid="added-banner"
                  className="rounded-lg border border-border bg-muted p-4"
                >
                  <p className="font-semibold text-success">{message.text}</p>
                  <p className="mt-1 text-muted-foreground">
                    Next, back to the order to price and review it.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Link
                      href={message.href}
                      className={buttonVariants({ size: "lg" })}
                      {...guideProps}
                    >
                      {orderId ? `Back to ${message.number} for pricing` : "Go to order"}{" "}
                      <ArrowRight aria-hidden className="size-4" />
                    </Link>
                    <Link
                      href={`/quote-to-cash/catalog${orderId ? `?order=${orderId}` : ""}`}
                      className={buttonVariants({ variant: "outline", size: "lg" })}
                    >
                      Keep browsing
                    </Link>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </aside>
      </div>

      {ok ? (
        <div className="mt-10 grid grid-cols-[minmax(0,1fr)] gap-10">
          <section aria-labelledby="wf-h">
            <h2 id="wf-h" className="mb-3 text-lg font-semibold">
              Price waterfall
            </h2>
            <WaterfallChart steps={ok.steps} currency={currency} />
          </section>

          <section aria-labelledby="trace-h">
            <h2 id="trace-h" className="mb-3 text-lg font-semibold">
              Price trace
            </h2>
            <TraceTable steps={ok.steps} currency={currency} showMargin={showMargin} />
          </section>

          {ok.schedule.length ? (
            <section aria-labelledby="sched-h" className="grid grid-cols-[minmax(0,1fr)] gap-4">
              <h2 id="sched-h" className="text-lg font-semibold">
                {product.ramp ? "Ramp schedule" : "Renewal schedule"}
              </h2>
              <ScheduleChart schedule={ok.schedule} currency={currency} />
              <ScheduleTable
                schedule={ok.schedule}
                currency={currency}
                caption={
                  product.ramp
                    ? "Quantity ramps by contract year"
                    : `Uplift of ${(product.uplift?.annualBps ?? 0) / 100}% per renewal, capped at ${(product.uplift?.capBps ?? 0) / 100}% over year 1`
                }
              />
            </section>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
