"use client";

import Link from "next/link";
import { useState } from "react";
import { JsonView } from "@/components/q2c/api-panel/json-view";
import { Button } from "@/components/ui/button";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import type { AUTH_EXAMPLE } from "@/lib/integrations/mapping";
import { cn } from "@/lib/utils";

type Preview = {
  salesforce: unknown;
  netsuite: unknown;
  auth: typeof AUTH_EXAMPLE;
};
const TABS = [
  { id: "salesforce", label: "CRM opportunity", sub: "Salesforce style" },
  { id: "netsuite", label: "ERP sales order", sub: "NetSuite style" },
] as const;

/**
 * The integration seam: what this order looks like to a CRM and an ERP, how a real integration would
 * authenticate, and a button that sends both payloads, signed, to the demo's own webhook inbox.
 * Nothing leaves the app.
 */
export function SyncPanel({ orderId, refreshKey }: { orderId: string; refreshKey: number }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Preview | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("salesforce");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);

  const key = `${orderId}:${refreshKey}`;
  async function load() {
    try {
      setData(await apiFetch<Preview>(`/api/v1/orders/${orderId}/sync`));
      setLoadedKey(key);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not build the payloads");
    }
  }

  async function send() {
    setBusy(true);
    setMsg(null);
    setError(null);
    try {
      const r = await apiFetch<{ sent: string[] }>(`/api/v1/orders/${orderId}/sync`, {
        method: "POST",
        body: {},
      });
      setMsg(`Sent ${r.sent.join(" and ")} to the demo inbox, signed.`);
    } catch (e) {
      setError(e instanceof ApiClientError || e instanceof Error ? e.message : "Could not send");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-labelledby="sync-h"
      className="rounded-2xl border border-border bg-card p-5"
      data-testid="sync-panel"
    >
      <h2 id="sync-h" className="text-lg font-semibold">
        CRM and ERP sync
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        See the order as a CRM opportunity and an ERP sales order, then send both, signed, to the
        demo inbox.
      </p>
      <Button
        size="sm"
        variant="outline"
        className="mt-3"
        aria-expanded={open}
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next && loadedKey !== key) void load();
        }}
      >
        {open ? "Hide payloads" : "Show payloads"}
      </Button>

      {open ? (
        <div className="mt-3 grid gap-3">
          <div role="tablist" aria-label="Target system" className="flex flex-wrap gap-2">
            {TABS.map((t) => (
              <button
                key={t.id}
                role="tab"
                type="button"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={cn(
                  "rounded-full border border-border px-3 py-1 text-sm",
                  tab === t.id ? "bg-primary text-primary-foreground" : "bg-card hover:bg-muted",
                )}
              >
                {t.label} <span className="text-xs opacity-80">({t.sub})</span>
              </button>
            ))}
          </div>
          {data ? (
            <>
              <JsonView value={data[tab]} label={`${tab} payload`} />
              <details className="text-sm">
                <summary className="cursor-pointer font-medium">
                  How a real integration signs in
                </summary>
                <p className="mt-2 text-xs text-muted-foreground">{data.auth.note}</p>
                <p className="mt-2 text-xs font-medium">
                  1. Get a token (OAuth2 client credentials)
                </p>
                <JsonView value={data.auth.token} label="Token request" />
                <p className="mt-2 text-xs font-medium">2. Upsert the record</p>
                <JsonView value={data.auth.request[tab]} label="Upsert request" />
                <p className="mt-2 text-xs text-muted-foreground">{data.auth.idempotency}</p>
              </details>
            </>
          ) : (
            <p role="status" className="text-sm text-muted-foreground">
              Building payloads…
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" onClick={send} disabled={busy}>
              {busy ? "Sending…" : "Send to demo inbox"}
            </Button>
            <Link
              href="/quote-to-cash/obligations/flows#hooks-h"
              className="text-sm text-link underline"
            >
              See deliveries
            </Link>
          </div>
        </div>
      ) : null}
      {msg ? (
        <p role="status" className="mt-2 text-sm text-success" data-testid="sync-sent">
          {msg}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      ) : null}
    </section>
  );
}
