"use client";

import { useEffect, useRef, useState } from "react";
import { PenLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import type { Contract } from "@/lib/contracts/types";
import { hashDocument } from "@/lib/hash";
import { fictionalAuditBlock } from "@/lib/signing/audit";
import { formatWhen } from "./bubbles";
import { SignaturePad } from "./signature-pad";
import type { Strokes } from "@/lib/contracts/signature-geometry";

interface Props {
  contract: Contract;
  onClose: () => void;
  onSigned: (c: Contract) => void;
}

/** Click-to-sign modal. Shows exactly what will be recorded: name, consent, time and the audit block with the document hash. */
export function SignDialog({ contract, onClose, onSigned }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState("");
  const [consent, setConsent] = useState(false);
  const [mode, setMode] = useState<"draw" | "type">("draw");
  const [strokes, setStrokes] = useState<Strokes>([]);
  const [hash, setHash] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [openedAt] = useState(() => new Date().toISOString());
  const audit = fictionalAuditBlock(contract.id);

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    let cancelled = false;
    // ProseMirror loads with the dialog, not with every contract page (the editor itself is lazy too).
    void import("@/lib/editor/changes")
      .then(({ parseDoc }) => hashDocument(parseDoc(contract.doc).toJSON()))
      .then((h) => !cancelled && setHash(h));
    return () => {
      cancelled = true;
    };
  }, [contract.doc]);

  const nameError = touched && name.trim().length < 2 ? "Type your full name to sign" : undefined;

  const markReady = mode === "type" || strokes.length > 0;

  async function submit() {
    setTouched(true);
    if (name.trim().length < 2 || !consent || !hash || !markReady) return;
    setBusy(true);
    setError(null);
    try {
      const signed = await apiFetch<Contract>(`/api/v1/contracts/${contract.id}/sign`, {
        method: "POST",
        body: {
          typedName: name.trim(),
          consent: true,
          documentHash: hash,
          mark: mode === "draw" ? { kind: "drawn", strokes } : { kind: "typed" },
        },
      });
      onSigned(signed);
    } catch (e) {
      setError(e instanceof ApiClientError || e instanceof Error ? e.message : "Signing failed");
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="sign-title"
      onClose={onClose}
      onCancel={(e) => {
        if (busy) e.preventDefault();
      }}
      className="m-auto w-[min(34rem,calc(100vw-2rem))] rounded-xl border border-border bg-card p-0 text-foreground shadow-xl backdrop:bg-black/50"
      data-testid="sign-dialog"
    >
      <form
        noValidate
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        className="grid gap-4 p-6"
      >
        <h2 id="sign-title" className="text-xl font-semibold">
          Sign {contract.number}
        </h2>
        <p className="text-sm text-muted-foreground">
          You are signing the final, approved content of this{" "}
          {contract.kind === "amendment" ? "amendment" : "contract"}. After signing it is locked and
          cannot be edited.
        </p>

        <Field
          id="sign-name"
          label="Type your full name"
          error={nameError}
          hint="Recorded as the signer's name."
        >
          {(p) => (
            <Input
              {...p}
              value={name}
              autoComplete="off"
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => setTouched(true)}
            />
          )}
        </Field>

        <fieldset className="grid gap-2">
          <legend id="sign-mark-h" className="text-sm font-medium">
            Your signature
          </legend>
          <div role="radiogroup" aria-labelledby="sign-mark-h" className="flex gap-4 text-sm">
            {(
              [
                ["draw", "Draw it"],
                ["type", "Use my typed name"],
              ] as const
            ).map(([v, label]) => (
              <label key={v} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="sign-mode"
                  className="size-4 accent-[var(--primary)]"
                  checked={mode === v}
                  onChange={() => setMode(v)}
                />
                {label}
              </label>
            ))}
          </div>
          {mode === "draw" ? (
            <SignaturePad value={strokes} onChange={setStrokes} labelledBy="sign-mark-h" />
          ) : (
            <p
              className="rounded-md border border-border bg-muted p-3 font-serif text-2xl italic"
              data-testid="typed-signature"
            >
              {name.trim() || "Your name"}
            </p>
          )}
        </fieldset>

        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-[var(--primary)]"
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
          />
          <span>I have read this document and agree to sign it electronically.</span>
        </label>

        <section
          aria-labelledby="audit-h"
          className="rounded-lg border border-border bg-muted p-3 text-sm"
        >
          <h3 id="audit-h" className="text-xs font-semibold uppercase tracking-wide">
            Audit block
          </h3>
          <dl className="mt-2 grid gap-1.5">
            <div className="grid grid-cols-[7.5rem_1fr] gap-2">
              <dt className="text-muted-foreground">Timestamp</dt>
              <dd data-testid="audit-time">{formatWhen(openedAt)}</dd>
            </div>
            <div className="grid grid-cols-[7.5rem_1fr] gap-2">
              <dt className="text-muted-foreground">IP address</dt>
              <dd data-testid="audit-ip">{audit.ipAddress}</dd>
            </div>
            <div className="grid grid-cols-[7.5rem_1fr] gap-2">
              <dt className="text-muted-foreground">User agent</dt>
              <dd data-testid="audit-ua">{audit.userAgent}</dd>
            </div>
            <div className="grid grid-cols-[7.5rem_1fr] gap-2">
              <dt className="text-muted-foreground">SHA-256</dt>
              <dd className="break-all font-mono text-xs" data-testid="audit-hash">
                {hash ?? "Computing…"}
              </dd>
            </div>
          </dl>
          <p className="mt-2 text-xs text-muted-foreground">
            The IP address and user agent are fictional demo values. Nothing about your device is
            recorded.
          </p>
        </section>

        <div aria-live="polite" className="min-h-5">
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
        </div>
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={() => ref.current?.close()}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={busy || !consent || !hash || !markReady || name.trim().length < 2}
          >
            <PenLine aria-hidden className="size-4" />
            {busy ? "Signing…" : "Sign contract"}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
