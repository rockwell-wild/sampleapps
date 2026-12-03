"use client";

import { StatusChip } from "@/components/ui/status-chip";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Check, Copy, Mail, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import type { Contract } from "@/lib/contracts/types";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface Props {
  contract: Contract;
  accountName: string;
  onClose: () => void;
  onChange: (c: Contract) => void;
}

/**
 * Invite reviewers. The invite is in-app: it is recorded on the contract, and the dialog shows the
 * email that would be sent plus a shareable link that opens the document as that reviewer.
 * Nothing is emailed.
 */
export function ReviewDialog({ contract, accountName, onClose, onChange }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  const reviewers = contract.reviewers ?? [];
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const link = (id: string) => `${origin}/quote-to-cash/contracts/${contract.id}?reviewer=${id}`;
  const nameError = touched && name.trim().length < 2 ? "Enter the reviewer's name" : undefined;
  const emailError =
    touched && !EMAIL_RE.test(email.trim()) ? "Enter a valid email address" : undefined;
  const valid = name.trim().length >= 2 && EMAIL_RE.test(email.trim());

  async function submit() {
    setTouched(true);
    if (!valid) return;
    setBusy(true);
    setError(null);
    try {
      const next = await apiFetch<Contract>(`/api/v1/contracts/${contract.id}/invites`, {
        method: "POST",
        body: {
          name: name.trim(),
          email: email.trim(),
          ...(message.trim() ? { message: message.trim() } : {}),
        },
      });
      onChange(next);
      setName("");
      setEmail("");
      setMessage("");
      setTouched(false);
    } catch (e) {
      setError(e instanceof ApiClientError || e instanceof Error ? e.message : "Invite failed");
    } finally {
      setBusy(false);
    }
  }

  async function copy(text: string, id: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
      setTimeout(() => setCopied((c) => (c === id ? null : c)), 2000);
    } catch {
      setError("Could not copy. Select the link and copy it manually.");
    }
  }

  const previewName = name.trim() || "Reviewer";
  const lastLink = reviewers.length
    ? link(reviewers[reviewers.length - 1]!.id)
    : `${origin}/quote-to-cash/contracts/${contract.id}?reviewer=…`;

  return (
    <dialog
      ref={ref}
      aria-labelledby="review-title"
      onClose={onClose}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(40rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-border bg-card p-0 text-foreground shadow-xl backdrop:bg-black/50"
      data-testid="review-dialog"
    >
      <div className="grid gap-5 p-6">
        <div>
          <h2 id="review-title" className="text-xl font-semibold">
            Send {contract.number} for review
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Invite a reviewer to this document. Demo only: no email is sent. You get the message and
            a link that opens the contract as that reviewer.
          </p>
        </div>

        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
          className="grid gap-3"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="rv-name" label="Reviewer name" error={nameError}>
              {(p) => (
                <Input
                  {...p}
                  value={name}
                  maxLength={80}
                  autoComplete="off"
                  onChange={(e) => setName(e.target.value)}
                />
              )}
            </Field>
            <Field
              id="rv-email"
              label="Reviewer email"
              error={emailError}
              hint="Use a fictional address."
            >
              {(p) => (
                <Input
                  {...p}
                  type="email"
                  value={email}
                  maxLength={120}
                  autoComplete="off"
                  onChange={(e) => setEmail(e.target.value)}
                />
              )}
            </Field>
          </div>
          <Field id="rv-msg" label="Message (optional)">
            {(p) => (
              <textarea
                {...p}
                value={message}
                maxLength={500}
                rows={3}
                onChange={(e) => setMessage(e.target.value)}
                className="w-full rounded-md border border-border bg-card px-3 py-2 text-sm"
              />
            )}
          </Field>

          <section
            aria-labelledby="rv-preview-h"
            className="rounded-lg border border-border bg-muted p-3 text-sm"
            data-testid="email-preview"
          >
            <h3
              id="rv-preview-h"
              className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide"
            >
              <Mail aria-hidden className="size-3.5" /> Email preview
            </h3>
            <dl className="mt-2 grid gap-1">
              <div className="grid grid-cols-[4rem_1fr] gap-2">
                <dt className="text-muted-foreground">To</dt>
                <dd className="break-all">
                  {email.trim() ? `${previewName} <${email.trim()}>` : previewName}
                </dd>
              </div>
              <div className="grid grid-cols-[4rem_1fr] gap-2">
                <dt className="text-muted-foreground">Subject</dt>
                <dd>
                  Review requested: {contract.number} for {accountName}
                </dd>
              </div>
            </dl>
            <div className="mt-2 grid gap-2 rounded-md border border-border bg-card p-3">
              <p>Hi {previewName},</p>
              <p>
                You have been invited to review {contract.number}, a Master Services Agreement and
                Order Form for {accountName}.
              </p>
              {message.trim() ? (
                <p className="whitespace-pre-wrap border-l-2 border-border pl-3 italic">
                  {message.trim()}
                </p>
              ) : null}
              <p className="break-all text-link underline">{lastLink}</p>
              <p className="text-xs text-muted-foreground">
                Sample app with fictional data. This email is not actually sent.
              </p>
            </div>
          </section>

          <div aria-live="polite" className="min-h-5">
            {error ? (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            ) : null}
          </div>
          <div>
            <Button type="submit" disabled={busy}>
              <Send aria-hidden className="size-4" />
              {busy ? "Sending…" : reviewers.length ? "Invite another reviewer" : "Send invite"}
            </Button>
          </div>
        </form>

        {reviewers.length ? (
          <section aria-labelledby="rv-list-h" data-testid="reviewer-list">
            <h3 id="rv-list-h" className="text-base font-semibold">
              Invited reviewers
            </h3>
            <ul className="mt-2 grid gap-2">
              {reviewers.map((r) => (
                <li key={r.id} className="grid gap-2 rounded-lg border border-border p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <span className="font-medium">{r.name}</span>{" "}
                      <span className="text-muted-foreground">{r.email}</span>
                    </span>
                    <StatusChip status={r.status === "approved" ? "Approved" : "Invited"} />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="min-w-0 flex-1 break-all rounded bg-muted px-2 py-1 text-xs">
                      {link(r.id)}
                    </code>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void copy(link(r.id), r.id)}
                      aria-label={`Copy review link for ${r.name}`}
                    >
                      {copied === r.id ? (
                        <Check aria-hidden className="size-4" />
                      ) : (
                        <Copy aria-hidden className="size-4" />
                      )}
                      {copied === r.id ? "Copied" : "Copy link"}
                    </Button>
                    <Link
                      href={`/quote-to-cash/contracts/${contract.id}?reviewer=${r.id}`}
                      className="text-sm text-link underline"
                      onClick={() => ref.current?.close()}
                    >
                      Open as {r.name}
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-muted-foreground">
              Links work in this demo session only. Reviews are recorded in the audit trail.
            </p>
          </section>
        ) : null}

        <div className="flex justify-end">
          <Button
            type="button"
            variant={reviewers.length ? "default" : "ghost"}
            onClick={() => ref.current?.close()}
          >
            {reviewers.length ? "Done" : "Cancel"}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
