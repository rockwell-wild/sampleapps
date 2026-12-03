"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/field";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import { formatBps, formatMoney, parseMajor } from "@/lib/money";
import type { Order } from "@/lib/orders/types";
import type { PlanEdit, PlanOption, SmartEvidence } from "@/lib/orders/price-plan";

interface PlanResponse {
  mode: "target" | "smart";
  netNow: number;
  alreadyAtTarget: boolean;
  options: PlanOption[];
  evidence: SmartEvidence | null;
}

const CONF_LABEL = { high: "High confidence", medium: "Medium confidence", low: "Low confidence" };

function OptionCard({
  o,
  cur,
  onApply,
  busy,
  primary,
}: {
  o: PlanOption;
  cur: Order["currency"];
  onApply: (edits: PlanEdit[]) => void;
  busy: boolean;
  primary: boolean;
}) {
  return (
    <section
      aria-label={o.label}
      className="rounded-xl border border-border p-3"
      data-testid={`plan-${o.id}`}
    >
      <h3 className="font-semibold">{o.label}</h3>
      <p className="mt-0.5 text-sm text-muted-foreground">{o.detail}</p>
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-xs text-muted-foreground">Net after</dt>
          <dd className="font-semibold tabular-nums">{formatMoney(o.netAfter, cur)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Margin</dt>
          <dd className="tabular-nums">{formatBps(o.marginAfterBps)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Blended discount</dt>
          <dd className="tabular-nums">{formatBps(o.blendedDiscountBps)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Lines changed</dt>
          <dd className="tabular-nums">{o.edits.length}</dd>
        </div>
      </dl>
      <ul className="mt-2 list-disc pl-5 text-sm text-muted-foreground">
        {o.shortfallMinor > 0 ? (
          <li>Still {formatMoney(o.shortfallMinor, cur)} above the target.</li>
        ) : null}
        {o.linesBelowFloor > 0 ? <li>{o.linesBelowFloor} lines below the margin floor.</li> : null}
        {o.linesBelowCost > 0 ? <li>{o.linesBelowCost} lines below cost.</li> : null}
        {o.needsApproval ? <li>Needs approval (a discount above 20%).</li> : null}
      </ul>
      <div className="mt-3 flex justify-end">
        <Button
          size="sm"
          variant={primary ? "default" : "outline"}
          disabled={busy || o.edits.length === 0}
          onClick={() => onApply(o.edits)}
        >
          Apply to the order
        </Button>
      </div>
    </section>
  );
}

/**
 * Plans a price without changing anything: Smart Price (from prior won deals) or a target price
 * with a margin floor. Applying sends the planned edits through the normal line editor.
 */
export function PricePlanner({
  order,
  mode,
  open,
  busy,
  onClose,
  onApply,
}: {
  order: Order;
  mode: "smart" | "target";
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onApply: (edits: PlanEdit[], note: string) => Promise<boolean>;
}) {
  const cur = order.currency;
  const [floor, setFloor] = useState("20");
  const [target, setTarget] = useState("");
  const [result, setResult] = useState<PlanResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function run() {
    const floorBps = Math.round(Number(floor) * 100);
    if (!Number.isFinite(floorBps) || floorBps < 0 || floorBps > 9500)
      return void setErr("Margin floor must be 0 to 95");
    let body: unknown = { mode: "smart", marginFloorBps: floorBps };
    if (mode === "target") {
      const minor = parseMajor(target, cur);
      if (minor === null || minor <= 0) return void setErr("Enter a target price");
      body = { mode: "target", targetNetMinor: minor, marginFloorBps: floorBps };
    }
    setLoading(true);
    setErr(null);
    try {
      setResult(
        await apiFetch<PlanResponse>(`/api/v1/orders/${order.id}/price-plan`, {
          method: "POST",
          body,
        }),
      );
    } catch (e) {
      setResult(null);
      setErr(e instanceof ApiClientError ? e.message : "Could not plan the price");
    } finally {
      setLoading(false);
    }
  }

  // Smart Price needs no input, so it plans as soon as the dialog opens. The sheet mounts this
  // component only while it is open, so state starts fresh each time.
  useEffect(() => {
    if (mode !== "smart") return;
    const t = setTimeout(() => void run(), 0);
    return () => clearTimeout(t);
    // run reads the inputs on purpose: only plan on open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const ev = result?.evidence ?? null;
  const apply = async (edits: PlanEdit[]) => {
    if (await onApply(edits, mode === "smart" ? "Applied Smart Price." : "Applied target price."))
      onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={mode === "smart" ? "Smart Price" : "Target price"}
      panelClassName="max-h-[85vh] overflow-y-auto"
      className="w-[min(94vw,44rem)]"
    >
      <div className="flex flex-wrap items-end gap-3">
        {mode === "target" ? (
          <div>
            <label htmlFor="pp-target" className="text-sm font-medium">
              Target net total ({cur})
            </label>
            <Input
              id="pp-target"
              inputMode="decimal"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              className="mt-1 w-44"
              placeholder={formatMoney(
                order.lines.reduce((a, l) => a + l.pricing.netTotalMinor, 0),
                cur,
              )}
            />
          </div>
        ) : null}
        <div>
          <label htmlFor="pp-floor" className="text-sm font-medium">
            Margin floor %
          </label>
          <Input
            id="pp-floor"
            inputMode="decimal"
            value={floor}
            onChange={(e) => setFloor(e.target.value)}
            className="mt-1 w-24"
          />
        </div>
        <Button onClick={() => void run()} disabled={loading || (mode === "target" && !target)}>
          {mode === "smart" ? "Recalculate" : "Find prices"}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        {mode === "smart"
          ? "Each line gets the median discount conceded on similar lines in prior won deals, held to your margin floor. Nothing changes until you apply."
          : "Discounts are spread so every line keeps the margin floor. If the target is out of reach you get the closest in-policy price and what it would take to go further."}
      </p>
      {err ? (
        <p role="alert" className="text-sm text-danger">
          {err}
        </p>
      ) : null}
      {loading ? (
        <p role="status" className="text-sm text-muted-foreground">
          Pricing the options…
        </p>
      ) : null}
      {result?.alreadyAtTarget ? (
        <p role="status" className="text-sm">
          The order is already at or under that price.
        </p>
      ) : null}

      {ev ? (
        <section
          aria-label="Evidence from prior won deals"
          data-testid="smart-evidence"
          className="rounded-xl bg-muted p-3 text-sm"
        >
          <p className="font-medium">
            Based on {ev.deals} prior won deals ({ev.lines} lines). Typical discount{" "}
            {formatBps(ev.medianBps)}, middle half {formatBps(ev.lowBps)} to {formatBps(ev.highBps)}
            . <span className="text-muted-foreground">{CONF_LABEL[ev.confidence]}.</span>
          </p>
          {ev.similar.length ? (
            <p className="mt-1 text-muted-foreground">
              Closest by size:{" "}
              {ev.similar
                .map((d) => `${d.account} ${d.orderNumber} (${formatBps(d.discountBps)})`)
                .join(", ")}
              .
            </p>
          ) : null}
          <div
            className="mt-2 max-h-44 overflow-auto"
            tabIndex={0}
            role="region"
            aria-label="Per line evidence"
          >
            <table className="w-full text-left">
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="py-1 pr-2">
                    Line
                  </th>
                  <th scope="col" className="py-1 pr-2 text-right">
                    Discount
                  </th>
                  <th scope="col" className="py-1 pr-2 text-right">
                    Won lines
                  </th>
                  <th scope="col" className="py-1">
                    Basis
                  </th>
                </tr>
              </thead>
              <tbody>
                {ev.perLine.map((p) => (
                  <tr key={p.lineId} className="border-t border-border">
                    <th scope="row" className="py-1 pr-2 font-medium">
                      {p.productName}
                    </th>
                    <td className="py-1 pr-2 text-right tabular-nums">
                      {formatBps(p.recommendedBps)}
                    </td>
                    <td className="py-1 pr-2 text-right tabular-nums">
                      {p.count} ({formatBps(p.lowBps, 0)} to {formatBps(p.highBps, 0)})
                    </td>
                    <td className="py-1">
                      {p.basis}, {p.confidence}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : mode === "smart" && result && !result.options.length ? (
        <p role="status" className="text-sm">
          There are no prior won deals to learn from yet. Load closed-won deals from Settings.
        </p>
      ) : null}

      {result?.options.map((o, i) => (
        <OptionCard
          key={o.id}
          o={o}
          cur={cur}
          busy={busy}
          primary={i === 0}
          onApply={(e) => void apply(e)}
        />
      ))}
      <div className="flex justify-end">
        <Button variant="outline" onClick={onClose}>
          Close
        </Button>
      </div>
    </Dialog>
  );
}
