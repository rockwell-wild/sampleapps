"use client";

import { RecordHeader } from "@/components/q2c/record-layout";
import { StatusChip } from "@/components/ui/status-chip";
import { useEffect, useState } from "react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { formatWhen } from "@/components/q2c/contract/bubbles";
import { ActivityPanel } from "@/components/q2c/activity-panel";
import { ObligationsPanel } from "@/components/q2c/obligations-panel";
import { RelatedRecords } from "@/components/q2c/related-records";
import { ScheduleTable, TraceTable } from "@/components/q2c/trace-table";
import { apiFetch } from "@/lib/api/client";
import type { Asset } from "@/lib/assets/types";
import { formatMoney } from "@/lib/money";
import { useQtcUi } from "@/lib/q2c/store";

export function AssetDetail({ assetId }: { assetId: string }) {
  const [asset, setAsset] = useState<Asset | null>(null);
  const [error, setError] = useState<string | null>(null);
  const showMargin = useQtcUi((s) => s.showMargin);
  useEffect(() => {
    apiFetch<Asset>(`/api/v1/assets/${assetId}`)
      .then(setAsset)
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load asset"));
  }, [assetId]);

  if (error)
    return (
      <p role="alert" className="text-danger">
        {error}
      </p>
    );
  if (!asset)
    return (
      <p role="status" className="text-muted-foreground">
        Loading asset…
      </p>
    );
  const c = asset.currency;
  return (
    <>
      <Breadcrumbs
        items={[
          { label: "Quote-to-Cash" },
          { label: "Assets", href: "/quote-to-cash/assets" },
          { label: asset.number },
        ]}
      />
      <RecordHeader
        title={`${asset.number} ${asset.productName}`}
        status={<StatusChip status={asset.status === "active" ? "Active" : "Removed"} />}
      />
      <div className="mt-6 grid gap-8 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-8">
          <section aria-labelledby="snap-h">
            <h2 id="snap-h" className="mb-2 text-lg font-semibold">
              Snapshot
            </h2>
            <dl className="grid gap-2 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs text-muted-foreground">Quantity</dt>
                <dd>{asset.qty}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Net price (full term)</dt>
                <dd data-testid="asset-net">{formatMoney(asset.netPriceMinor, c)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Term</dt>
                <dd>
                  {asset.termEnd
                    ? `${asset.termStart} to ${asset.termEnd} (${asset.termMonths} months)`
                    : "One-time purchase"}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Created by</dt>
                <dd>{asset.origin.type === "order" ? "Order, on signature" : "Amendment"}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-xs text-muted-foreground">Configuration</dt>
                <dd className="break-words">{asset.configSummary}</dd>
              </div>
            </dl>
          </section>
          <section aria-labelledby="rev-h">
            <h2 id="rev-h" className="mb-2 text-lg font-semibold">
              Amendment history
            </h2>
            {asset.revisions.length === 0 ? (
              <p className="text-sm text-muted-foreground">Unchanged since it was sold.</p>
            ) : (
              <ol className="grid gap-2 text-sm" data-testid="asset-revisions">
                {asset.revisions.map((r, i) => (
                  <li key={i} className="rounded-lg border border-border p-3">
                    <p className="font-medium">{r.description}</p>
                    <p className="text-muted-foreground">
                      Quantity {r.qtyBefore} to {r.qtyAfter}. Net {formatMoney(r.netBeforeMinor, c)}{" "}
                      to {formatMoney(r.netAfterMinor, c)}.
                    </p>
                    <p className="text-xs text-muted-foreground">{formatWhen(r.at)}</p>
                  </li>
                ))}
              </ol>
            )}
          </section>
          <section aria-labelledby="trace-h">
            <h2 id="trace-h" className="mb-2 text-lg font-semibold">
              Price trace at signing
            </h2>
            <div className="relative overflow-x-auto">
              <TraceTable steps={asset.pricing.steps} currency={c} showMargin={showMargin} />
            </div>
            {asset.pricing.schedule.length ? (
              <div className="mt-6">
                <ScheduleTable
                  schedule={asset.pricing.schedule}
                  currency={c}
                  caption="Schedule by contract year"
                />
              </div>
            ) : null}
          </section>
        </div>
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4">
          <RelatedRecords type="asset" id={asset.id} />
          <ObligationsPanel kind="asset" id={asset.id} />
          <ActivityPanel kind="asset" id={asset.id} />
        </div>
      </div>
    </>
  );
}
