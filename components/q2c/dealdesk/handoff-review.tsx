"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { Button } from "@/components/ui/button";
import { ApiClientError, apiFetch } from "@/lib/api/client";

/** Mirrors `handoffView` (lib/api/responses/assistant.ts). Every figure is formatted by the server from the engine. */
interface Outcome {
  percent: number;
  net: string;
  margin: string | null;
  path: "none" | "review" | "approval";
  label: string;
  reasons: string[];
}
interface HandoffView {
  id: string;
  status: "open" | "applied";
  expiresAt: string;
  order: {
    id: string;
    number: string;
    account: string;
    currency: string;
    editable: boolean;
    lines: Array<{
      product: string;
      qty: number;
      termMonths: number;
      discountPercent: number;
      net: string;
    }>;
  };
  asks: string[];
  explanation: string;
  limits: { approvalAbovePercent: number; maxPercent: number };
  suggestedPercent: number | null;
  current: Outcome;
  preview: Outcome | null;
  applied: { percent: number; at: string } | null;
}

const ID_RE = /^[A-Za-z0-9_-]{22}$/;
const base = (id: string) => `/api/v1/dealdesk/handoffs/${id}`;
const pct = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2).replace(/0$/, "")}%`;

function OutcomeBox({ title, o, testId }: { title: string; o: Outcome; testId: string }) {
  return (
    <div className="rounded-lg border border-border p-4" data-testid={testId}>
      <p className="text-sm text-muted-foreground">{title}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums">{o.net}</p>
      <p className="mt-1 text-sm">
        Discount {pct(o.percent)}
        {o.margin ? `, margin ${o.margin}` : ""}
      </p>
      <p
        className={`mt-2 text-sm font-medium ${o.path === "approval" ? "text-danger" : o.path === "review" ? "text-warning" : ""}`}
      >
        {o.label}
      </p>
      {o.reasons.length ? (
        <ul className="mt-1 list-disc pl-5 text-sm text-muted-foreground">
          {o.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * A connected agent's hand-off: the order it built, what the customer asked for, and the engine's preview
 * of the discount. A person applies it here; the server plans and prices it and the approval rules apply.
 */
export function HandoffReview({ id }: { id: string }) {
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "ok"; view: HandoffView }
    | { kind: "missing"; message: string }
    | { kind: "error" }
  >(
    ID_RE.test(id)
      ? { kind: "loading" }
      : { kind: "missing", message: "This review link is not valid or has expired." },
  );
  const [percent, setPercent] = useState("");
  const [busy, setBusy] = useState<null | "preview" | "apply" | "open">(null);
  const [error, setError] = useState<string | null>(null);

  const show = useCallback((view: HandoffView) => {
    setState({ kind: "ok", view });
    const p = view.preview?.percent ?? view.suggestedPercent ?? view.current.percent;
    setPercent(String(p));
  }, []);

  useEffect(() => {
    if (!ID_RE.test(id)) return;
    let cancelled = false;
    apiFetch<HandoffView>(base(id))
      .then((v) => !cancelled && show(v))
      .catch(
        (e: unknown) =>
          !cancelled &&
          setState(
            e instanceof ApiClientError && (e.status === 404 || e.status === 410)
              ? { kind: "missing", message: e.message }
              : { kind: "error" },
          ),
      );
    return () => {
      cancelled = true;
    };
  }, [id, show]);

  const value = Number(percent);
  const valid =
    state.kind === "ok" &&
    percent.trim() !== "" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= state.view.limits.maxPercent &&
    Math.round(value * 100) === Math.round(value * 100 * 1e6) / 1e6;

  async function run(kind: "preview" | "apply") {
    setBusy(kind);
    setError(null);
    try {
      const v =
        kind === "preview"
          ? await apiFetch<HandoffView>(`${base(id)}?percent=${encodeURIComponent(String(value))}`)
          : await apiFetch<HandoffView>(`${base(id)}/apply`, {
              method: "POST",
              body: { percent: value },
            });
      show(v);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(null);
    }
  }

  async function open() {
    setBusy("open");
    setError(null);
    try {
      const r = await apiFetch<{ orderId: string }>(`${base(id)}/open`, { method: "POST" });
      // A full load: everything held in memory belongs to the workspace this browser just left.
      window.location.replace(`${window.location.origin}/quote-to-cash/orders/${r.orderId}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not open the order");
      setBusy(null);
    }
  }

  return (
    <>
      <Breadcrumbs
        items={[{ label: "Quote-to-Cash", href: "/quote-to-cash" }, { label: "Agent hand-off" }]}
      />
      <h1 className="text-2xl font-semibold tracking-tight">
        Review a deal from a connected agent
      </h1>
      <p className="mt-1 max-w-prose text-sm text-muted-foreground">
        An agent connected over MCP built this quote from a customer email. It cannot apply a
        discount or approve anything, so it handed the deal to you. Every price here comes from the
        pricing engine. All data is fictional.
      </p>
      <div className="mt-6" aria-busy={state.kind === "loading"}>
        {state.kind === "loading" ? (
          <p className="text-sm text-muted-foreground" role="status">
            Loading the deal…
          </p>
        ) : state.kind !== "ok" ? (
          <div
            role="alert"
            className="rounded-lg border border-border p-4 text-sm"
            data-testid="handoff-missing"
          >
            {state.kind === "missing" ? state.message : "The deal could not be loaded. Try again."}{" "}
            <Link href="/quote-to-cash" className="text-link underline">
              Back to Quote-to-Cash
            </Link>
          </div>
        ) : (
          <Review
            v={state.view}
            percent={percent}
            setPercent={setPercent}
            valid={valid}
            busy={busy}
            error={error}
            onPreview={() => void run("preview")}
            onApply={() => void run("apply")}
            onOpen={() => void open()}
          />
        )}
      </div>
    </>
  );
}

function Review(p: {
  v: HandoffView;
  percent: string;
  setPercent: (s: string) => void;
  valid: boolean;
  busy: null | "preview" | "apply" | "open";
  error: string | null;
  onPreview: () => void;
  onApply: () => void;
  onOpen: () => void;
}) {
  const { v } = p;
  return (
    <div className="flex flex-col gap-6" data-testid="handoff-review">
      <section>
        <h2 className="text-lg font-semibold">
          {v.order.number} for {v.order.account}
        </h2>
        <p className="text-sm text-muted-foreground">
          {v.order.currency}. This link works until{" "}
          {new Date(v.expiresAt).toLocaleString("en-US", { timeZone: "UTC" })} UTC.
        </p>
      </section>

      <section aria-labelledby="handoff-asks">
        <h3 id="handoff-asks" className="font-medium">
          What needs a person
        </h3>
        <ul className="mt-1 list-disc pl-5 text-sm" data-testid="handoff-asks">
          {v.asks.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
        <p className="mt-2 max-w-prose text-sm text-muted-foreground">{v.explanation}</p>
      </section>

      <section aria-labelledby="handoff-lines">
        <h3 id="handoff-lines" className="font-medium">
          Lines
        </h3>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-sm" data-testid="handoff-lines">
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th className="py-1 pr-4 font-normal">Product</th>
                <th className="py-1 pr-4 text-right font-normal">Qty</th>
                <th className="py-1 pr-4 text-right font-normal">Term</th>
                <th className="py-1 pr-4 text-right font-normal">Discount</th>
                <th className="py-1 text-right font-normal">Net</th>
              </tr>
            </thead>
            <tbody>
              {v.order.lines.map((l, i) => (
                <tr key={i} className="border-b border-border last:border-0">
                  <td className="py-1 pr-4">{l.product}</td>
                  <td className="py-1 pr-4 text-right tabular-nums">{l.qty}</td>
                  <td className="py-1 pr-4 text-right tabular-nums">{l.termMonths} mo</td>
                  <td className="py-1 pr-4 text-right tabular-nums">{pct(l.discountPercent)}</td>
                  <td className="py-1 text-right tabular-nums">{l.net}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="grid gap-4 sm:grid-cols-2">
        <OutcomeBox title="As it stands" o={v.current} testId="handoff-current" />
        {v.preview ? (
          <OutcomeBox
            title={`With ${pct(v.preview.percent)} on every line`}
            o={v.preview}
            testId="handoff-preview"
          />
        ) : null}
      </section>

      {v.applied ? (
        <p role="status" className="text-sm font-medium" data-testid="handoff-applied">
          A {pct(v.applied.percent)} discount was applied on{" "}
          {new Date(v.applied.at).toLocaleString("en-US", { timeZone: "UTC" })} UTC. The agent sees
          it the next time it reads the order.
        </p>
      ) : null}

      {v.order.editable ? (
        <section aria-labelledby="handoff-discount" className="max-w-md">
          <h3 id="handoff-discount" className="font-medium">
            Discount on every line
          </h3>
          <p className="text-sm text-muted-foreground">
            {v.suggestedPercent !== null
              ? `The customer's ask works out to ${pct(v.suggestedPercent)}. `
              : ""}
            Above {pct(v.limits.approvalAbovePercent)} the order needs discount approval; the most
            is {pct(v.limits.maxPercent)}.
          </p>
          <form
            className="mt-3 flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              p.onPreview();
            }}
          >
            <label className="flex flex-col gap-1 text-sm">
              Percent
              <input
                type="number"
                inputMode="decimal"
                min={0}
                max={v.limits.maxPercent}
                step={0.01}
                value={p.percent}
                onChange={(e) => p.setPercent(e.target.value)}
                className="w-28 rounded-lg border border-border bg-background px-3 py-2 tabular-nums"
                data-testid="handoff-percent"
              />
            </label>
            <Button type="submit" variant="outline" disabled={!p.valid || p.busy !== null}>
              Preview
            </Button>
            <Button
              type="button"
              disabled={!p.valid || p.busy !== null}
              onClick={p.onApply}
              data-testid="handoff-apply"
            >
              Apply {p.valid ? pct(Number(p.percent)) : ""}
            </Button>
          </form>
        </section>
      ) : (
        <p className="text-sm" data-testid="handoff-locked">
          Pricing is locked: this order already has a contract.
        </p>
      )}

      {p.error ? (
        <p role="alert" className="text-sm text-danger">
          {p.error}
        </p>
      ) : null}

      <section className="max-w-prose border-t border-border pt-4">
        <Button
          variant="outline"
          onClick={p.onOpen}
          disabled={p.busy !== null}
          data-testid="handoff-open"
        >
          Open in Quote-to-Cash
        </Button>
        <p className="mt-2 text-sm text-muted-foreground">
          Moves this browser onto the agent&apos;s workspace, to submit the order for approval or
          keep working on it. What you have here now is left behind, and you can come back with
          Leave this workspace in Settings.
        </p>
      </section>
    </div>
  );
}
