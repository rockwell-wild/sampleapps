"use client";

import { RecordHeader } from "@/components/q2c/record-layout";
import { StatusChip } from "@/components/ui/status-chip";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Plus, Trash2, Undo2 } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { ConfigPanel } from "@/components/q2c/config-panel";
import { ActivityPanel } from "@/components/q2c/activity-panel";
import { ObligationsPanel } from "@/components/q2c/obligations-panel";
import { RelatedRecords } from "@/components/q2c/related-records";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import type { Account } from "@/lib/accounts/schema";
import { computeDelta } from "@/lib/amendments/engine";
import { prorationText } from "@/lib/amendments/format";
import type { Amendment, AmendmentDelta, AmendmentOp, DeltaLine } from "@/lib/amendments/types";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import type { Asset } from "@/lib/assets/types";
import { getProduct, localizeProduct, PRODUCTS } from "@/lib/catalog";
import type { Contract } from "@/lib/contracts/types";
import { addDays, maxDate, minDate } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { evaluate } from "@/lib/rules/evaluate";
import type { Selection } from "@/lib/rules";

function DeltaTable({
  title,
  lines,
  currency,
}: {
  title: string;
  lines: DeltaLine[];
  currency: AmendmentDelta["currency"];
}) {
  if (!lines.length) return null;
  return (
    <div
      className="relative overflow-x-auto"
      tabIndex={0}
      role="region"
      aria-label={`${title}, scrollable`}
    >
      <table className="w-full min-w-[40rem] border-collapse text-sm">
        <caption className="mb-1 text-left text-sm font-semibold">{title}</caption>
        <thead>
          <tr className="border-b border-border text-left">
            <th scope="col" className="py-1.5 pr-3 font-semibold">
              Item
            </th>
            <th scope="col" className="py-1.5 pr-3 font-semibold">
              Change
            </th>
            <th scope="col" className="py-1.5 pr-3 text-right font-semibold">
              Qty
            </th>
            <th scope="col" className="py-1.5 pr-3 font-semibold">
              Prorated period
            </th>
            <th scope="col" className="py-1.5 text-right font-semibold">
              Price change
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={`${l.kind}-${l.opIndex}`} className="border-b border-border align-top">
              <th scope="row" className="py-1.5 pr-3 text-left font-medium">
                {l.productName}
              </th>
              <td className="py-1.5 pr-3">
                {l.description}
                <span className="block text-xs text-muted-foreground">{l.note}</span>
              </td>
              <td className="py-1.5 pr-3 text-right tabular-nums">
                {l.qtyBefore ?? "none"} to {l.qtyAfter ?? "none"}
              </td>
              <td className="py-1.5 pr-3">{prorationText(l.proration)}</td>
              <td
                className={`py-1.5 text-right tabular-nums ${l.deltaMinor < 0 ? "text-danger" : ""}`}
              >
                {formatMoney(l.deltaMinor, currency)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function DeltaSummary({ delta }: { delta: AmendmentDelta }) {
  const c = delta.currency;
  return (
    <div className="grid gap-5" data-testid="delta-summary">
      <DeltaTable title="Items added" lines={delta.added} currency={c} />
      <DeltaTable title="Items removed" lines={delta.removed} currency={c} />
      <DeltaTable title="Items changed" lines={delta.changed} currency={c} />
      <p className="text-sm">
        <span className="font-semibold">
          {delta.totalMinor < 0 ? "Net credit" : "Net additional fees"}:
        </span>{" "}
        <span className="text-lg font-bold tabular-nums" data-testid="delta-total">
          {formatMoney(delta.totalMinor, c)}
        </span>
        {delta.coTermEnd ? (
          <span className="ml-2 text-xs text-muted-foreground">Co-term end {delta.coTermEnd}</span>
        ) : null}
      </p>
    </div>
  );
}

export function AmendmentView({ amendmentId }: { amendmentId: string }) {
  const router = useRouter();
  const [amendment, setAmendment] = useState<Amendment | null>(null);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [account, setAccount] = useState<Account | null>(null);
  const [parent, setParent] = useState<Contract | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ops, setOps] = useState<AmendmentOp[]>([]);
  const [effectiveDate, setEffectiveDate] = useState("");
  const [qtyFor, setQtyFor] = useState<{ id: string; text: string } | null>(null);
  const [upgradeFor, setUpgradeFor] = useState<{ id: string; selection: Selection } | null>(null);
  const [addForm, setAddForm] = useState({
    productId: "pinecrest-workflow",
    qty: "10",
    term: 12,
    coTerm: true,
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [allForParent, setAllForParent] = useState<Amendment[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const a = await apiFetch<Amendment>(`/api/v1/amendments/${amendmentId}`);
        const [ledger, acc, p, list] = await Promise.all([
          apiFetch<{ data: Asset[] }>(`/api/v1/assets?orderId=${a.orderId}`),
          apiFetch<Account>(`/api/v1/accounts/${a.accountId}`),
          apiFetch<Contract>(`/api/v1/contracts/${a.parentContractId}`),
          apiFetch<{ data: Amendment[] }>("/api/v1/amendments"),
        ]);
        if (cancelled) return;
        setAmendment(a);
        setOps(a.ops);
        setEffectiveDate(a.effectiveDate);
        setAssets(ledger.data);
        setAccount(acc);
        setParent(p);
        setAllForParent(list.data.filter((x) => x.parentContractId === a.parentContractId));
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load amendment");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [amendmentId]);

  // The term the effective date must fall in (the server enforces the same bounds).
  const live = assets.filter((x) => x.status === "active");
  const termStart = minDate(live.map((x) => x.termStart));
  const termEnd = maxDate(live.flatMap((x) => (x.termEnd ? [x.termEnd] : [])));

  const result = useMemo(
    () =>
      account && amendment?.mode === "lines"
        ? computeDelta({
            assets,
            ops,
            effectiveDate: effectiveDate || amendment.effectiveDate,
            currency: account.currency,
            customerType: account.customerType,
          })
        : null,
    [assets, ops, effectiveDate, account, amendment],
  );

  const addProduct = useMemo(() => {
    const p = getProduct(addForm.productId);
    return p && account ? localizeProduct(p, account.currency) : null;
  }, [addForm.productId, account]);

  if (error && !amendment)
    return (
      <p role="alert" className="text-danger">
        {error}
      </p>
    );
  if (!amendment || !account || !parent)
    return (
      <p role="status" className="text-muted-foreground">
        Loading amendment…
      </p>
    );

  const editable = amendment.mode === "lines" && amendment.contractId === null;
  const savedOps = JSON.stringify(amendment.ops);
  const dirty = JSON.stringify(ops) !== savedOps || effectiveDate !== amendment.effectiveDate;
  const opFor = (assetId: string) => ops.findIndex((o) => "assetId" in o && o.assetId === assetId);
  const removeOp = (index: number) => setOps((o) => o.filter((_, i) => i !== index));
  const setOp = (op: AmendmentOp) =>
    setOps((o) => {
      const idx =
        "assetId" in op ? o.findIndex((x) => "assetId" in x && x.assetId === op.assetId) : -1;
      return idx >= 0 ? o.map((x, i) => (i === idx ? op : x)) : [...o, op];
    });

  async function persist(): Promise<Amendment | null> {
    setBusy(true);
    setMessage(null);
    try {
      const saved = await apiFetch<Amendment>(`/api/v1/amendments/${amendment!.id}`, {
        method: "PATCH",
        body: { ops, effectiveDate, rev: amendment!.rev },
      });
      setAmendment(saved);
      return saved;
    } catch (e) {
      const details =
        e instanceof ApiClientError
          ? (e.body?.error.details as { errors?: string[] } | undefined)
          : undefined;
      setMessage(details?.errors?.join(" ") ?? (e instanceof Error ? e.message : "Could not save"));
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    const saved = await persist();
    if (saved) setMessage("Changes saved.");
  }

  async function createDocument() {
    if (dirty && !(await persist())) return;
    setBusy(true);
    try {
      const r = await apiFetch<{ contract: Contract }>(
        `/api/v1/amendments/${amendment!.id}/contract`,
        { method: "POST" },
      );
      router.push(`/quote-to-cash/contracts/${r.contract.id}`);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not create the amendment document");
      setBusy(false);
    }
  }

  function addItem() {
    const qty = Number(addForm.qty);
    if (!addProduct || !Number.isInteger(qty) || qty < 1) {
      setMessage("Enter a whole-number quantity of at least 1.");
      return;
    }
    const annual = addProduct.billing === "annual";
    setOps((o) => [
      ...o,
      {
        op: "add",
        productId: addProduct.id,
        qty,
        termMonths: annual ? addForm.term : 0,
        selection: addProduct.defaultSelection as Record<string, string | string[]> | undefined,
        coTerm: annual && addForm.coTerm,
      },
    ]);
    setMessage(null);
  }

  const upgradeProduct = upgradeFor
    ? getProduct(assets.find((a) => a.id === upgradeFor.id)?.productId ?? "")
    : null;
  const upgradeEval =
    upgradeFor && upgradeProduct?.config
      ? evaluate(
          upgradeProduct.config,
          upgradeFor.selection,
          assets.find((a) => a.id === upgradeFor.id)?.qty ?? 0,
        )
      : null;
  const describeOp = (o: AmendmentOp): string => {
    if (o.op === "add")
      return `Add ${o.qty} x ${getProduct(o.productId)?.name ?? o.productId}${o.coTerm ? " (co-termed)" : ""}`;
    const a = assets.find((x) => x.id === o.assetId);
    const name = a?.productName ?? o.assetId;
    return o.op === "remove"
      ? `Remove ${name}`
      : o.op === "changeQty"
        ? `Change ${name} to ${o.qty}`
        : `Upgrade ${name}`;
  };

  return (
    <>
      <Breadcrumbs
        items={[
          { label: account.name, href: `/quote-to-cash/accounts/${amendment.accountId}` },
          { label: parent.number, href: `/quote-to-cash/contracts/${parent.id}` },
          { label: amendment.number },
        ]}
      />
      <RecordHeader
        title={amendment.number}
        status={<StatusChip status={amendment.status === "active" ? "Applied" : "Draft"} />}
        meta={
          <>
            {amendment.mode === "terms" ? "Contract terms amendment" : "Line-item amendment"} of{" "}
            <Link href={`/quote-to-cash/contracts/${parent.id}`} className="text-link underline">
              {parent.number}
            </Link>
            , effective {amendment.effectiveDate}.
          </>
        }
        actions={
          amendment.contractId ? (
            <Button asChild variant="outline" size="sm">
              <Link href={`/quote-to-cash/contracts/${amendment.contractId}`}>
                Open the amendment document
              </Link>
            </Button>
          ) : null
        }
      />

      <div className="mt-6 grid gap-8 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-8">
          {amendment.mode === "terms" ? (
            <p className="rounded-md border border-border bg-muted p-3 text-sm">
              Edit the terms in the amendment document. Your changes appear as redlines against the
              signed version, then go through the same review and signature.
            </p>
          ) : (
            <>
              <section aria-labelledby="ledger-h">
                <h2 id="ledger-h" className="mb-1 text-lg font-semibold">
                  What has been sold
                </h2>
                <p className="mb-3 text-sm text-muted-foreground">
                  Assets on {parent.number}. Choose what to change; the delta below is prorated by
                  days to the end of each term.
                </p>
                <div
                  className="relative overflow-x-auto"
                  tabIndex={0}
                  role="region"
                  aria-label="What has been sold, scrollable"
                >
                  <table
                    className="w-full min-w-[46rem] border-collapse text-sm"
                    data-testid="ledger"
                  >
                    <caption className="sr-only">Asset ledger</caption>
                    <thead>
                      <tr className="border-b border-border text-left">
                        <th scope="col" className="py-2 pr-3 font-semibold">
                          Asset
                        </th>
                        <th scope="col" className="py-2 pr-3 text-right font-semibold">
                          Qty
                        </th>
                        <th scope="col" className="py-2 pr-3 font-semibold">
                          Term
                        </th>
                        <th scope="col" className="py-2 pr-3 text-right font-semibold">
                          Net price
                        </th>
                        {editable ? (
                          <th scope="col" className="py-2 font-semibold">
                            Change
                          </th>
                        ) : (
                          <th scope="col" className="py-2 font-semibold">
                            Status
                          </th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {assets.map((a) => {
                        const idx = opFor(a.id);
                        const recurring = a.termEnd !== null;
                        const configurable = Boolean(getProduct(a.productId)?.config);
                        return (
                          <tr
                            key={a.id}
                            className="border-b border-border align-top"
                            data-asset={a.productId}
                          >
                            <th scope="row" className="py-2 pr-3 text-left font-medium">
                              <Link
                                href={`/quote-to-cash/assets/${a.id}`}
                                className="text-link underline"
                              >
                                {a.number}
                              </Link>{" "}
                              {a.productName}
                              <span className="block text-xs font-normal text-muted-foreground">
                                {a.configSummary}
                              </span>
                            </th>
                            <td className="py-2 pr-3 text-right tabular-nums">{a.qty}</td>
                            <td className="py-2 pr-3">
                              {a.termEnd ? `${a.termStart} to ${a.termEnd}` : "One-time"}
                            </td>
                            <td className="py-2 pr-3 text-right tabular-nums">
                              {formatMoney(a.netPriceMinor, a.currency)}
                            </td>
                            <td className="py-2">
                              {a.status === "removed" ? (
                                <Badge>Removed</Badge>
                              ) : !editable ? (
                                <Badge>Active</Badge>
                              ) : idx >= 0 ? (
                                <div className="flex flex-wrap items-center gap-2">
                                  <Badge>{describeOp(ops[idx]!)}</Badge>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => removeOp(idx)}
                                    aria-label={`Undo change to ${a.productName}`}
                                  >
                                    <Undo2 aria-hidden className="size-3.5" /> Undo
                                  </Button>
                                </div>
                              ) : (
                                <div className="flex flex-wrap gap-1.5">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => {
                                      setQtyFor({ id: a.id, text: String(a.qty) });
                                      setUpgradeFor(null);
                                    }}
                                    aria-label={`Change quantity of ${a.productName}`}
                                  >
                                    Change qty
                                  </Button>
                                  {configurable && recurring ? (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => {
                                        setUpgradeFor({
                                          id: a.id,
                                          selection: (a.config ?? {}) as Selection,
                                        });
                                        setQtyFor(null);
                                      }}
                                      aria-label={`Upgrade ${a.productName}`}
                                    >
                                      Upgrade
                                    </Button>
                                  ) : null}
                                  {recurring ? (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => setOp({ op: "remove", assetId: a.id })}
                                      aria-label={`Remove ${a.productName}`}
                                    >
                                      <Trash2 aria-hidden className="size-3.5" /> Remove
                                    </Button>
                                  ) : null}
                                </div>
                              )}
                              {qtyFor?.id === a.id ? (
                                <form
                                  className="mt-2 flex items-end gap-2"
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    const q = Number(qtyFor.text);
                                    if (Number.isInteger(q) && q > 0) {
                                      setOp({ op: "changeQty", assetId: a.id, qty: q });
                                      setQtyFor(null);
                                    }
                                  }}
                                >
                                  <Field id={`qty-${a.id}`} label="New quantity">
                                    {(p) => (
                                      <Input
                                        {...p}
                                        className="h-9 w-28"
                                        type="number"
                                        min={1}
                                        value={qtyFor.text}
                                        onChange={(e) =>
                                          setQtyFor({ id: a.id, text: e.target.value })
                                        }
                                      />
                                    )}
                                  </Field>
                                  <Button size="sm" type="submit">
                                    Apply
                                  </Button>
                                  <Button
                                    size="sm"
                                    type="button"
                                    variant="ghost"
                                    onClick={() => setQtyFor(null)}
                                  >
                                    Cancel
                                  </Button>
                                </form>
                              ) : null}
                              {upgradeFor?.id === a.id &&
                              upgradeProduct?.config &&
                              upgradeEval &&
                              account ? (
                                <div className="mt-3 grid gap-3 rounded-lg border border-border p-3">
                                  <ConfigPanel
                                    model={
                                      localizeProduct(upgradeProduct, account.currency).config!
                                    }
                                    selection={upgradeFor.selection}
                                    evaluation={upgradeEval}
                                    currency={account.currency}
                                    unit={upgradeProduct.unit}
                                    annual={upgradeProduct.billing === "annual"}
                                    onChange={(attr, value) =>
                                      setUpgradeFor((u) =>
                                        u
                                          ? { ...u, selection: { ...u.selection, [attr]: value } }
                                          : u,
                                      )
                                    }
                                  />
                                  {!upgradeEval.valid ? (
                                    <ul
                                      role="status"
                                      className="list-disc pl-5 text-xs text-danger"
                                    >
                                      {upgradeEval.violations.map((v) => (
                                        <li key={v.ruleId}>{v.message}</li>
                                      ))}
                                    </ul>
                                  ) : null}
                                  <div className="flex gap-2">
                                    <Button
                                      size="sm"
                                      disabled={!upgradeEval.valid}
                                      onClick={() => {
                                        setOp({
                                          op: "upgrade",
                                          assetId: a.id,
                                          selection: upgradeFor.selection as Record<
                                            string,
                                            string | string[]
                                          >,
                                        });
                                        setUpgradeFor(null);
                                      }}
                                    >
                                      Apply upgrade
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => setUpgradeFor(null)}
                                    >
                                      Cancel
                                    </Button>
                                  </div>
                                </div>
                              ) : null}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>

              {editable ? (
                <section
                  aria-labelledby="add-h"
                  className="rounded-xl border border-border bg-card p-4"
                >
                  <h2 id="add-h" className="mb-3 text-lg font-semibold">
                    Add an item
                  </h2>
                  <form
                    className="grid gap-3 sm:grid-cols-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      addItem();
                    }}
                  >
                    <Field id="add-product" label="Product" className="sm:col-span-2">
                      {(p) => (
                        <Select
                          {...p}
                          value={addForm.productId}
                          onChange={(e) => setAddForm((f) => ({ ...f, productId: e.target.value }))}
                        >
                          {PRODUCTS.map((pr) => (
                            <option key={pr.id} value={pr.id}>
                              {pr.name}
                            </option>
                          ))}
                        </Select>
                      )}
                    </Field>
                    <Field id="add-qty" label="Quantity">
                      {(p) => (
                        <Input
                          {...p}
                          type="number"
                          min={1}
                          value={addForm.qty}
                          onChange={(e) => setAddForm((f) => ({ ...f, qty: e.target.value }))}
                        />
                      )}
                    </Field>
                    {addProduct?.billing === "annual" ? (
                      <Field id="add-term" label="Term (when not co-termed)">
                        {(p) => (
                          <Select
                            {...p}
                            value={addForm.term}
                            onChange={(e) =>
                              setAddForm((f) => ({ ...f, term: Number(e.target.value) }))
                            }
                          >
                            {(addProduct.termOptions ?? [12, 24, 36]).map((m) => (
                              <option key={m} value={m}>
                                {m} months
                              </option>
                            ))}
                          </Select>
                        )}
                      </Field>
                    ) : null}
                    {addProduct?.billing === "annual" ? (
                      <label className="flex items-center gap-2 text-sm sm:col-span-2">
                        <input
                          type="checkbox"
                          className="size-4 accent-[var(--primary)]"
                          checked={addForm.coTerm}
                          onChange={(e) => setAddForm((f) => ({ ...f, coTerm: e.target.checked }))}
                        />
                        Co-term to the end of the current subscription (prorated)
                      </label>
                    ) : null}
                    <div className="sm:col-span-2">
                      <Button type="submit" variant="outline">
                        <Plus aria-hidden className="size-4" /> Add to amendment
                      </Button>
                    </div>
                  </form>
                </section>
              ) : null}

              <section aria-labelledby="delta-h" className="grid gap-4">
                <h2 id="delta-h" className="text-lg font-semibold">
                  Pricing delta
                </h2>
                {editable ? (
                  <Field
                    id="effective"
                    label="Effective date"
                    hint="Charges and credits are prorated from this date to the end of each term."
                  >
                    {(p) => (
                      <Input
                        {...p}
                        className="max-w-xs"
                        type="date"
                        min={termStart ?? undefined}
                        max={termEnd ? addDays(termEnd, -1) : undefined}
                        value={effectiveDate}
                        onChange={(e) => setEffectiveDate(e.target.value)}
                      />
                    )}
                  </Field>
                ) : null}
                {editable && ops.length > 0 ? (
                  <ul
                    className="flex flex-wrap gap-2"
                    aria-label="Pending changes"
                    data-testid="pending-ops"
                  >
                    {ops.map((o, i) => (
                      <li
                        key={i}
                        className="flex items-center gap-1 rounded-full border border-border bg-muted px-3 py-1 text-xs"
                      >
                        {describeOp(o)}
                        <button
                          type="button"
                          onClick={() => removeOp(i)}
                          className="ml-1 rounded-full px-1 hover:bg-card"
                          aria-label={`Remove change: ${describeOp(o)}`}
                        >
                          ×
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {editable && result && !result.ok ? (
                  <ul
                    role="alert"
                    className="list-disc pl-5 text-sm text-danger"
                    data-testid="delta-errors"
                  >
                    {result.errors.map((e) => (
                      <li key={e}>{e}</li>
                    ))}
                  </ul>
                ) : null}
                {editable && ops.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No changes yet. Change, remove or add items above.
                  </p>
                ) : null}
                {result?.ok && ops.length > 0 ? <DeltaSummary delta={result.delta} /> : null}
                {!editable && amendment.delta ? <DeltaSummary delta={amendment.delta} /> : null}
              </section>

              {editable ? (
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    variant="outline"
                    onClick={() => void save()}
                    disabled={busy || !dirty || !(result?.ok ?? false)}
                  >
                    Save changes
                  </Button>
                  <Button
                    onClick={() => void createDocument()}
                    disabled={busy || ops.length === 0 || !(result?.ok ?? false)}
                  >
                    Create amendment document
                  </Button>
                  <span aria-live="polite" className="text-sm text-muted-foreground">
                    {message ?? (dirty ? "Unsaved changes" : "")}
                  </span>
                </div>
              ) : null}
            </>
          )}
        </div>

        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-6">
          <RelatedRecords type="amendment" id={amendment.id} />
          <ObligationsPanel kind="amendment" id={amendment.id} />
          <ActivityPanel kind="amendment" id={amendment.id} />
          <section
            aria-labelledby="hist-h"
            className="rounded-xl border border-border bg-card p-4"
            data-testid="amendment-history"
          >
            <h2 id="hist-h" className="text-base font-semibold">
              Amendment history of {parent.number}
            </h2>
            <ol className="mt-2 grid gap-1.5 text-sm">
              {allForParent.map((a) => (
                <li key={a.id}>
                  <Link
                    href={`/quote-to-cash/amendments/${a.id}`}
                    className="text-link underline"
                    aria-current={a.id === amendment.id ? "page" : undefined}
                  >
                    {a.number}
                  </Link>{" "}
                  <span className="text-muted-foreground">
                    {a.mode === "terms" ? "terms" : "lines"},{" "}
                    {a.status === "active" ? "applied" : "draft"}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>
    </>
  );
}
