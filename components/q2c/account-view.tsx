"use client";

import { userName } from "@/lib/access/model";
import { useAccess } from "@/components/q2c/access/use-access";
import { KeyFigures, RecordHeader, RecordLayout } from "@/components/q2c/record-layout";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Dices, FilePlus2, Save } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { HistoryPanel } from "@/components/q2c/history-panel";
import { ActivityPanel } from "@/components/q2c/activity-panel";
import { ObligationsPanel } from "@/components/q2c/obligations-panel";
import { RelatedRecords } from "@/components/q2c/related-records";
import { OwnerControl } from "@/components/q2c/access/owner-control";
import { DeleteRecord } from "@/components/q2c/delete-record";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import {
  ACCOUNT_CURRENCIES,
  COUNTRIES,
  CUSTOMER_TYPES,
  INDUSTRIES,
  PAYMENT_TERMS,
  accountFieldsSchema,
  type Account,
  type AccountFields,
} from "@/lib/accounts/schema";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import { pickCurrent, setStoredAccountId } from "@/lib/q2c/current-account";
import type { Order } from "@/lib/orders/types";
import { useGuideProps } from "@/components/q2c/guide-cue";

type Errors = Record<string, string>;

function pick(a: Account): AccountFields {
  const { name, industry, address, billingContact, paymentTerms, currency, customerType } = a;
  return {
    name,
    industry,
    address: { ...address },
    billingContact: { ...billingContact },
    paymentTerms,
    currency,
    customerType,
  };
}

function validate(f: AccountFields): Errors {
  const r = accountFieldsSchema.safeParse(f);
  if (r.success) return {};
  const errs: Errors = {};
  for (const issue of r.error.issues) errs[issue.path.join(".")] ??= issue.message;
  return errs;
}

/** One account's record: the editable details on the left, related records and history on the right. */
export function AccountView({ accountId }: { accountId: string }) {
  const { can, why, whyNotEdit } = useAccess();
  const router = useRouter();
  const [account, setAccount] = useState<Account | null>(null);
  const orderGuide = useGuideProps(true);
  const [form, setForm] = useState<AccountFields | null>(null);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<null | "load" | "save" | "regen" | "order">("load");
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const adopt = useCallback((a: Account) => {
    setStoredAccountId(a.id);
    setAccount(a);
    setForm(pick(a));
    setTouched({});
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const a = await apiFetch<Account>(`/api/v1/accounts/${accountId}`);
        if (!cancelled) adopt(a);
      } catch (e) {
        if (!cancelled)
          setMessage({
            kind: "error",
            text:
              e instanceof ApiClientError && e.status === 404
                ? "This account was not found. It may have been deleted."
                : e instanceof Error
                  ? e.message
                  : "Could not load account",
          });
      } finally {
        if (!cancelled) setBusy(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [adopt, accountId]);

  const errors = useMemo(() => (form ? validate(form) : {}), [form]);
  const dirty = useMemo(
    () => (account && form ? JSON.stringify(pick(account)) !== JSON.stringify(form) : false),
    [account, form],
  );
  const show = (path: string) => (touched[path] ? errors[path] : undefined);
  const touch = (path: string) => setTouched((t) => ({ ...t, [path]: true }));

  function set<K extends keyof AccountFields>(key: K, value: AccountFields[K]) {
    setForm((f) => (f ? { ...f, [key]: value } : f));
    setMessage(null);
  }
  function setNested<K extends "address" | "billingContact">(
    key: K,
    field: keyof AccountFields[K],
    value: string,
  ) {
    setForm((f) => (f ? { ...f, [key]: { ...f[key], [field]: value } } : f));
    setMessage(null);
  }

  async function run<T>(
    kind: "save" | "regen" | "order",
    fn: () => Promise<T>,
    okText?: string,
  ): Promise<T | undefined> {
    setBusy(kind);
    setMessage(null);
    try {
      const r = await fn();
      if (okText) setMessage({ kind: "ok", text: okText });
      return r;
    } catch (e) {
      const text =
        e instanceof ApiClientError && e.status === 409
          ? "This account changed elsewhere. Reload the page and try again."
          : e instanceof ApiClientError && e.status === 429
            ? "Too many requests. Please wait a moment and try again."
            : e instanceof Error
              ? e.message
              : "Request failed";
      setMessage({ kind: "error", text });
      return undefined;
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    if (!account || !form) return;
    setTouched(Object.fromEntries(Object.keys(errors).map((k) => [k, true])));
    if (Object.keys(errors).length) {
      setMessage({ kind: "error", text: "Fix the highlighted fields before saving." });
      return;
    }
    const updated = await run(
      "save",
      () =>
        apiFetch<Account>(`/api/v1/accounts/${account.id}`, {
          method: "PATCH",
          body: { ...form, rev: account.rev },
        }),
      "Account saved.",
    );
    if (updated) adopt(updated);
  }

  async function regenerate() {
    if (!account) return;
    const updated = await run(
      "regen",
      () => apiFetch<Account>(`/api/v1/accounts/${account.id}/regenerate`, { method: "POST" }),
      "Generated a new fictional account.",
    );
    if (updated) adopt(updated);
  }

  async function createOrder() {
    if (!account) return;
    if (dirty) {
      setMessage({ kind: "error", text: "Save your changes before creating an order." });
      return;
    }
    const order = await run("order", () =>
      apiFetch<Order>("/api/v1/orders", { method: "POST", body: { accountId: account.id } }),
    );
    if (order) router.push(`/quote-to-cash/orders/${order.id}`);
  }

  if (!form || !account) {
    return (
      <div className="min-h-screen">
        <Breadcrumbs
          items={[
            { label: "Quote-to-Cash" },
            { label: "Accounts", href: "/quote-to-cash/accounts" },
            { label: "Account" },
          ]}
        />
        <h1 className="text-2xl font-semibold tracking-tight">Account</h1>
        <p className="mt-4 text-muted-foreground" role="status">
          {busy === "load" ? "Loading account…" : null}
        </p>
        {message?.kind === "error" ? (
          <p role="alert" className="mt-4 text-danger">
            {message.text}{" "}
            <Link href="/quote-to-cash/accounts" className="text-link underline">
              Back to accounts
            </Link>
          </p>
        ) : null}
      </div>
    );
  }

  const disabled = busy !== null;
  return (
    <>
      <Breadcrumbs
        items={[
          { label: "Quote-to-Cash" },
          { label: "Accounts", href: "/quote-to-cash/accounts" },
          { label: account.name },
        ]}
      />
      <div>
        <RecordHeader
          title={account.name}
          meta={`A fictional customer owned by ${userName(account.ownerId)}. Edit anything, or regenerate a new one.`}
          actions={
            <>
              <OwnerControl kind="account" id={account.id} ownerId={account.ownerId} />
              <Button
                variant="outline"
                onClick={regenerate}
                disabled={disabled || Boolean(whyNotEdit("account", account.ownerId))}
                title={whyNotEdit("account", account.ownerId)}
              >
                <Dices aria-hidden className="size-4" />
                Regenerate
              </Button>
              <Button
                onClick={createOrder}
                disabled={disabled || !can("order:create")}
                title={why("order:create")}
                {...orderGuide}
              >
                <FilePlus2 aria-hidden className="size-4" />
                Start an order
              </Button>
              <DeleteRecord
                kind="account"
                id={account.id}
                label={account.name}
                consequence="Its orders and draft contracts go with it."
                after="/quote-to-cash/accounts"
              />
            </>
          }
        />
      </div>

      <KeyFigures
        items={[
          { label: "Industry", value: account.industry },
          { label: "Customer", value: account.customerType === "new" ? "New" : "Existing" },
          { label: "Currency", value: account.currency },
          { label: "Payment terms", value: account.paymentTerms },
        ]}
      />
      <RecordLayout
        main={
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
            className="grid gap-4"
          >
            <fieldset className="grid gap-4 rounded-2xl border border-border bg-card p-5 sm:grid-cols-2">
              <legend className="sr-only">Company</legend>
              <h2 aria-hidden className="text-base font-semibold sm:col-span-2">
                Company
              </h2>
              <Field id="name" label="Company name" error={show("name")} className="sm:col-span-2">
                {(p) => (
                  <Input
                    {...p}
                    value={form.name}
                    maxLength={80}
                    onChange={(e) => set("name", e.target.value)}
                    onBlur={() => touch("name")}
                  />
                )}
              </Field>
              <Field id="industry" label="Industry" error={show("industry")}>
                {(p) => (
                  <Select
                    {...p}
                    value={form.industry}
                    onChange={(e) => set("industry", e.target.value as AccountFields["industry"])}
                    onBlur={() => touch("industry")}
                  >
                    {INDUSTRIES.map((i) => (
                      <option key={i}>{i}</option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field
                id="customerType"
                label="Customer type"
                hint="Affects promotion eligibility."
                error={show("customerType")}
              >
                {(p) => (
                  <Select
                    {...p}
                    value={form.customerType}
                    onChange={(e) =>
                      set("customerType", e.target.value as AccountFields["customerType"])
                    }
                  >
                    {CUSTOMER_TYPES.map((i) => (
                      <option key={i} value={i}>
                        {i === "new" ? "New customer" : "Existing customer"}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field id="paymentTerms" label="Payment terms" error={show("paymentTerms")}>
                {(p) => (
                  <Select
                    {...p}
                    value={form.paymentTerms}
                    onChange={(e) =>
                      set("paymentTerms", e.target.value as AccountFields["paymentTerms"])
                    }
                  >
                    {PAYMENT_TERMS.map((i) => (
                      <option key={i}>{i}</option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field
                id="currency"
                label="Currency"
                hint="New orders use this currency at fixed demo rates. Existing orders keep theirs."
                error={show("currency")}
              >
                {(p) => (
                  <Select
                    {...p}
                    value={form.currency}
                    onChange={(e) => set("currency", e.target.value as AccountFields["currency"])}
                  >
                    {ACCOUNT_CURRENCIES.map((i) => (
                      <option key={i}>{i}</option>
                    ))}
                  </Select>
                )}
              </Field>
            </fieldset>

            <fieldset className="grid gap-4 rounded-2xl border border-border bg-card p-5 sm:grid-cols-2">
              <legend className="sr-only">Address</legend>
              <h2 aria-hidden className="text-base font-semibold sm:col-span-2">
                Address
              </h2>
              <Field
                id="address-line1"
                label="Street"
                error={show("address.line1")}
                className="sm:col-span-2"
              >
                {(p) => (
                  <Input
                    {...p}
                    value={form.address.line1}
                    maxLength={80}
                    onChange={(e) => setNested("address", "line1", e.target.value)}
                    onBlur={() => touch("address.line1")}
                  />
                )}
              </Field>
              <Field id="address-city" label="City" error={show("address.city")}>
                {(p) => (
                  <Input
                    {...p}
                    value={form.address.city}
                    maxLength={60}
                    onChange={(e) => setNested("address", "city", e.target.value)}
                    onBlur={() => touch("address.city")}
                  />
                )}
              </Field>
              <Field id="address-region" label="State or region" error={show("address.region")}>
                {(p) => (
                  <Input
                    {...p}
                    value={form.address.region}
                    maxLength={40}
                    onChange={(e) => setNested("address", "region", e.target.value)}
                    onBlur={() => touch("address.region")}
                  />
                )}
              </Field>
              <Field id="address-postal" label="Postal code" error={show("address.postalCode")}>
                {(p) => (
                  <Input
                    {...p}
                    value={form.address.postalCode}
                    maxLength={12}
                    onChange={(e) => setNested("address", "postalCode", e.target.value)}
                    onBlur={() => touch("address.postalCode")}
                  />
                )}
              </Field>
              <Field id="address-country" label="Country" error={show("address.country")}>
                {(p) => (
                  <Select
                    {...p}
                    value={form.address.country}
                    onChange={(e) => setNested("address", "country", e.target.value)}
                  >
                    {COUNTRIES.map((i) => (
                      <option key={i}>{i}</option>
                    ))}
                  </Select>
                )}
              </Field>
            </fieldset>

            <fieldset className="grid gap-4 rounded-2xl border border-border bg-card p-5 sm:grid-cols-2">
              <legend className="sr-only">Billing contact</legend>
              <h2 aria-hidden className="text-base font-semibold sm:col-span-2">
                Billing contact
              </h2>
              <Field id="contact-name" label="Name" error={show("billingContact.name")}>
                {(p) => (
                  <Input
                    {...p}
                    value={form.billingContact.name}
                    maxLength={80}
                    onChange={(e) => setNested("billingContact", "name", e.target.value)}
                    onBlur={() => touch("billingContact.name")}
                  />
                )}
              </Field>
              <Field id="contact-email" label="Email" error={show("billingContact.email")}>
                {(p) => (
                  <Input
                    {...p}
                    type="email"
                    inputMode="email"
                    value={form.billingContact.email}
                    maxLength={120}
                    onChange={(e) => setNested("billingContact", "email", e.target.value)}
                    onBlur={() => touch("billingContact.email")}
                  />
                )}
              </Field>
              <Field id="contact-phone" label="Phone" error={show("billingContact.phone")}>
                {(p) => (
                  <Input
                    {...p}
                    type="tel"
                    value={form.billingContact.phone}
                    maxLength={20}
                    onChange={(e) => setNested("billingContact", "phone", e.target.value)}
                    onBlur={() => touch("billingContact.phone")}
                  />
                )}
              </Field>
            </fieldset>

            <div className="flex flex-wrap items-center gap-4">
              <Button type="submit" disabled={disabled || !dirty}>
                <Save aria-hidden className="size-4" />
                Save changes
              </Button>
              <span className="text-sm text-muted-foreground">
                {dirty ? "Unsaved changes" : `Saved (revision ${account.rev})`}
              </span>
            </div>
            <div aria-live="polite" className="min-h-6">
              {message ? (
                <p
                  role={message.kind === "error" ? "alert" : "status"}
                  className={message.kind === "error" ? "text-danger" : "text-success"}
                >
                  {message.text}
                </p>
              ) : null}
            </div>
          </form>
        }
        rail={
          <>
            <RelatedRecords type="account" id={account.id} refreshKey={account.rev} />
            <ObligationsPanel kind="account" id={account.id} />
            <HistoryPanel history={account.history} />
            <ActivityPanel kind="account" id={account.id} refreshKey={account.rev} />
          </>
        }
      />
    </>
  );
}

/** Old /account links: open the most recent account (making one if the session has none). */
export function AccountRedirect() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let off = false;
    (async () => {
      try {
        const { data } = await apiFetch<{ data: Account[] }>("/api/v1/accounts");
        const a =
          pickCurrent(data) ??
          (await apiFetch<Account>("/api/v1/accounts", {
            method: "POST",
            body: { withSampleHistory: true },
          }));
        if (!off) {
          setStoredAccountId(a.id);
          router.replace(`/quote-to-cash/accounts/${a.id}`);
        }
      } catch (e) {
        if (!off) setError(e instanceof Error ? e.message : "Could not open the account");
      }
    })();
    return () => {
      off = true;
    };
  }, [router]);
  return error ? (
    <p role="alert" className="text-danger">
      {error}
    </p>
  ) : (
    <p role="status" className="text-muted-foreground">
      Opening your account…
    </p>
  );
}
