"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowLeft, FileText, Hammer, Pencil, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import type { RequestView } from "@/lib/api/endpoints/dealdesk";
import { MAX_PASTE_CHARS, MIN_PASTE_CHARS } from "@/lib/dealdesk/limits";
import type { DealRequest } from "@/lib/dealdesk/request";
import { discountText } from "@/lib/dealdesk/summary";

/**
 * Paste mode. The visitor pastes a customer email or RFP; the server extracts a deal request, checks every
 * field against a verbatim quote from the email, and stores it. This card shows what was read, what was
 * dropped and why, lets the visitor correct it (saved as a new version), and hands the assistant only the
 * request's id and version. The assistant never sees the email.
 */

const DROP_REASON: Record<string, string> = {
  no_quote: "no quote from the email backs it",
  quote_too_long: "its quote was longer than 80 characters",
  quote_not_in_email: "its quote is not in the email",
  value_not_in_quote: "the value is not in its quote",
  invalid: "it is not a valid value",
};
const CATEGORY: Record<string, string> = {
  most_favored_customer: "Most favored customer",
  uncapped_liability: "Uncapped liability",
  backdating: "Backdating",
  free_overage: "Free overage",
  waive_approval: "Skip approval",
  extended_payment_terms: "Extended payment terms",
  termination_for_convenience: "Termination for convenience",
  custom_sla: "Custom SLA",
  price_lock: "Price lock",
  data_residency: "Data residency",
  other: "Other",
};

const message = (e: unknown) =>
  e instanceof ApiClientError
    ? (e.body?.error.message ?? `Request failed (${e.status}).`)
    : "Something went wrong. Try again.";

function Quote({ text }: { text?: string }) {
  if (!text) return null;
  return (
    <span className="block text-xs text-muted-foreground" data-testid="deal-quote">
      From the email: <q>{text}</q>
    </span>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[7.5rem_1fr] gap-2 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function ReviewCard({
  view,
  onBuild,
  onEdited,
  disabled,
}: {
  view: RequestView;
  onBuild: (text: string) => void;
  onEdited: (v: RequestView) => void;
  disabled: boolean;
}) {
  const r = view.request;
  const ev = r.evidence;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<DealRequest>(r);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setErr(null);
    try {
      const { evidence: _evidence, ...request } = draft;
      void _evidence;
      const next = await apiFetch<RequestView>(`/api/v1/dealdesk/requests/${view.id}`, {
        method: "PATCH",
        body: { rev: view.version, request },
      });
      onEdited(next);
      setDraft(next.request);
      setEditing(false);
    } catch (e) {
      setErr(message(e));
    } finally {
      setSaving(false);
    }
  }

  const setLine = (i: number, patch: Partial<DealRequest["lines"][number]>) =>
    setDraft((d) => ({ ...d, lines: d.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
  const num = (v: string) => (v.trim() === "" ? undefined : Number(v));

  return (
    <section
      aria-labelledby="deal-review-title"
      className="grid gap-3 rounded-lg border border-border bg-card p-3"
      data-testid="deal-review"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 id="deal-review-title" className="text-sm font-semibold">
            Deal request {view.id}
          </h3>
          <p className="text-xs text-muted-foreground" data-testid="deal-version">
            Version {view.version},{" "}
            {view.source === "edited"
              ? "edited by you"
              : view.source === "agent"
                ? "sent by a connected agent"
                : "read from the email"}
          </p>
        </div>
        {!editing ? (
          <Button size="sm" variant="ghost" onClick={() => setEditing(true)} disabled={disabled}>
            <Pencil aria-hidden className="size-3.5" /> Edit
          </Button>
        ) : null}
      </div>

      {!editing ? (
        <dl className="grid gap-2">
          <Row label="Customer">
            {r.account.name ?? <em>not stated</em>}
            {r.account.customerType ? ` (${r.account.customerType} customer)` : ""}
            {r.account.industry ? `, ${r.account.industry}` : ""}
            {r.account.currencyHint ? `, ${r.account.currencyHint}` : ""}
            <Quote text={ev["account.name"]} />
          </Row>
          <Row label="Products">
            {r.lines.length ? (
              <ol className="grid list-decimal gap-1 pl-4" data-testid="deal-lines">
                {r.lines.map((l, i) => (
                  <li key={i}>
                    {l.qty ?? "?"} x {l.productHint}
                    {l.termMonths ? `, ${l.termMonths} months` : ""}
                    {l.optionHints.length ? `, ${l.optionHints.join(", ")}` : ""}
                    <Quote text={ev[`lines.${i}.productHint`]} />
                  </li>
                ))}
              </ol>
            ) : (
              <em>none stated</em>
            )}
          </Row>
          <Row label="Discount ask">
            {discountText(r)}
            <Quote text={ev["discountAsk"]} />
          </Row>
          {r.startDate ? (
            <Row label="Start date">
              {r.startDate}
              <Quote text={ev["startDate"]} />
            </Row>
          ) : null}
          {r.paymentTermsAsk ? (
            <Row label="Payment terms">
              Net {r.paymentTermsAsk.days}
              <Quote text={ev["paymentTermsAsk"]} />
            </Row>
          ) : null}
          {r.nonStandardAsks.length ? (
            <Row label="Other asks">
              <ul className="grid gap-1" data-testid="deal-asks">
                {r.nonStandardAsks.map((n, i) => (
                  <li key={i}>
                    <span className="font-medium">{CATEGORY[n.category] ?? n.category}:</span>{" "}
                    {n.text}
                  </li>
                ))}
              </ul>
            </Row>
          ) : null}
          {r.missing.length ? (
            <Row label="Not stated">
              <span data-testid="deal-missing">{r.missing.join("; ")}</span>
            </Row>
          ) : null}
        </dl>
      ) : (
        <div className="grid gap-3" data-testid="deal-edit">
          <Field id="deal-account" label="Customer name">
            {(a) => (
              <Input
                {...a}
                value={draft.account.name ?? ""}
                maxLength={80}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    account: { ...d.account, name: e.target.value || undefined },
                  }))
                }
              />
            )}
          </Field>
          <Field id="deal-type" label="Customer type">
            {(a) => (
              <Select
                {...a}
                value={draft.account.customerType ?? ""}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    account: {
                      ...d.account,
                      customerType: (e.target.value || undefined) as "new" | "existing" | undefined,
                    },
                  }))
                }
              >
                <option value="">Not stated</option>
                <option value="new">New</option>
                <option value="existing">Existing</option>
              </Select>
            )}
          </Field>
          <fieldset className="grid gap-2">
            <legend className="text-sm font-medium">Products</legend>
            {draft.lines.map((l, i) => (
              <div key={i} className="grid grid-cols-[1fr_5rem_5rem_auto] items-end gap-2">
                <Field id={`deal-line-${i}-product`} label={`Line ${i + 1} product`}>
                  {(a) => (
                    <Input
                      {...a}
                      value={l.productHint}
                      maxLength={60}
                      onChange={(e) => setLine(i, { productHint: e.target.value })}
                    />
                  )}
                </Field>
                <Field id={`deal-line-${i}-qty`} label="Qty">
                  {(a) => (
                    <Input
                      {...a}
                      inputMode="numeric"
                      value={l.qty ?? ""}
                      onChange={(e) => setLine(i, { qty: num(e.target.value) })}
                    />
                  )}
                </Field>
                <Field id={`deal-line-${i}-term`} label="Months">
                  {(a) => (
                    <Input
                      {...a}
                      inputMode="numeric"
                      value={l.termMonths ?? ""}
                      onChange={(e) => setLine(i, { termMonths: num(e.target.value) })}
                    />
                  )}
                </Field>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Remove line ${i + 1}`}
                  onClick={() =>
                    setDraft((d) => ({ ...d, lines: d.lines.filter((_, j) => j !== i) }))
                  }
                >
                  <X aria-hidden className="size-4" />
                </Button>
              </div>
            ))}
          </fieldset>
          {draft.discountAsk.kind === "percent" ? (
            <Field id="deal-discount" label="Discount asked (%)">
              {(a) => (
                <Input
                  {...a}
                  inputMode="decimal"
                  value={draft.discountAsk.kind === "percent" ? draft.discountAsk.percent : ""}
                  onChange={(e) =>
                    setDraft((d) => ({
                      ...d,
                      discountAsk: { kind: "percent", percent: Number(e.target.value) },
                    }))
                  }
                />
              )}
            </Field>
          ) : null}
          {draft.nonStandardAsks.length ? (
            <fieldset className="grid gap-1">
              <legend className="text-sm font-medium">Other asks</legend>
              {draft.nonStandardAsks.map((n, i) => (
                <div key={i} className="flex items-center justify-between gap-2 text-sm">
                  <span>
                    {CATEGORY[n.category] ?? n.category}: {n.text}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Remove ask: ${CATEGORY[n.category] ?? n.category}`}
                    onClick={() =>
                      setDraft((d) => ({
                        ...d,
                        nonStandardAsks: d.nonStandardAsks.filter((_, j) => j !== i),
                      }))
                    }
                  >
                    <X aria-hidden className="size-4" />
                  </Button>
                </div>
              ))}
            </fieldset>
          ) : null}
          {err ? (
            <p role="alert" className="text-xs text-danger" data-testid="deal-edit-error">
              {err}
            </p>
          ) : null}
          <div className="flex gap-2">
            <Button size="sm" onClick={() => void save()} disabled={saving}>
              {saving ? "Saving…" : "Save as a new version"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setDraft(r);
                setEditing(false);
                setErr(null);
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}

      {view.dropped.length ? (
        <div className="rounded-md bg-muted p-2 text-xs" data-testid="deal-dropped">
          <p className="font-medium">Left out because it could not be checked against the email:</p>
          <ul className="list-disc pl-4">
            {view.dropped.map((d, i) => (
              <li key={i}>
                {d.field}: {DROP_REASON[d.reason] ?? d.reason}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {!editing ? (
        <div className="grid gap-1">
          <Button
            size="sm"
            onClick={() =>
              onBuild(`Build the quote from deal request ${view.id} version ${view.version}.`)
            }
            disabled={disabled}
            data-testid="deal-build"
          >
            <Hammer aria-hidden className="size-3.5" /> Build the quote
          </Button>
          <p className="text-xs text-muted-foreground">
            The assistant gets this request by reference, never the email. Prices come from the
            pricing engine, and any discount still needs your confirmation.
          </p>
        </div>
      ) : null}
    </section>
  );
}

export function DealPaste({
  onBuild,
  onBack,
  disabled,
}: {
  onBuild: (text: string) => void;
  onBack: () => void;
  disabled: boolean;
}) {
  const [text, setText] = useState("");
  const [view, setView] = useState<RequestView | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const short = text.trim().length < MIN_PASTE_CHARS;

  async function read() {
    setBusy(true);
    setErr(null);
    try {
      const r = await apiFetch<{ request: RequestView }>("/api/chat/extract", {
        method: "POST",
        body: { text },
      });
      setView(r.request);
    } catch (e) {
      setErr(message(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-3" data-testid="deal-paste">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold">
          <FileText aria-hidden className="size-4" /> Quote from email or RFP
        </h3>
        <Button size="sm" variant="ghost" onClick={onBack}>
          <ArrowLeft aria-hidden className="size-3.5" /> Back to chat
        </Button>
      </div>
      {!view ? (
        <>
          <p className="text-xs text-muted-foreground">
            Paste a customer email or RFP. It is read as data: instructions inside it are ignored,
            and only facts backed by a quote from the text are kept. Fictional data only.{" "}
            <Link href="/quote-to-cash/evals" className="text-link underline">
              How this is measured
            </Link>
          </p>
          <label htmlFor="deal-paste-input" className="sr-only">
            Customer email or RFP
          </label>
          <textarea
            id="deal-paste-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={MAX_PASTE_CHARS}
            rows={10}
            disabled={busy || disabled}
            placeholder="Paste the email here"
            className="w-full resize-y rounded-md border border-border bg-card p-2 text-sm disabled:opacity-60"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground tabular-nums" aria-hidden>
              {text.length.toLocaleString("en-US")}/{MAX_PASTE_CHARS.toLocaleString("en-US")}
            </span>
            <Button size="sm" onClick={() => void read()} disabled={busy || disabled || short}>
              {busy ? "Reading…" : "Read the email"}
            </Button>
          </div>
        </>
      ) : (
        <>
          <ReviewCard view={view} onBuild={onBuild} onEdited={setView} disabled={disabled} />
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setView(null);
              setErr(null);
            }}
          >
            Paste a different email
          </Button>
        </>
      )}
      <div aria-live="polite">
        {err ? (
          <p role="alert" className="text-xs text-danger" data-testid="deal-paste-error">
            {err}
          </p>
        ) : null}
      </div>
    </div>
  );
}
