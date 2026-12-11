"use client";

import { userName } from "@/lib/access/model";
import { ContractLetterhead, SignatureBlock } from "./contract-sheet";
import { useAccess } from "@/components/q2c/access/use-access";
import { RecordHeader } from "@/components/q2c/record-layout";
import { StatusChip } from "@/components/ui/status-chip";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { FilePenLine, PenLine, RefreshCw, Send, UserPlus } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { ActivityPanel } from "@/components/q2c/activity-panel";
import { ObligationsPanel } from "@/components/q2c/obligations-panel";
import { RelatedRecords } from "@/components/q2c/related-records";
import { OwnerControl } from "@/components/q2c/access/owner-control";
import { DeleteRecord } from "@/components/q2c/delete-record";
import { Button } from "@/components/ui/button";
import type { Account } from "@/lib/accounts/schema";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import { isLocked, STATUS_LABEL } from "@/lib/contracts/state";
import type { Contract, ContractStatus } from "@/lib/contracts/types";
import type { Order } from "@/lib/orders/types";
import type { ContractApproval as ApprovalRule } from "@/lib/contracts/approval-rule";
import { orderStage } from "@/lib/orders/stage";
import { useGuide } from "@/lib/q2c/guide";
import { useGuideProps } from "@/components/q2c/guide-cue";
import { cn } from "@/lib/utils";
import { formatWhen } from "./bubbles";
import { AmendDialog } from "./amend-dialog";
import { RenewDialog } from "./renew-dialog";
import { AuditTrail, SignaturePanel } from "./signature-panels";
import { ReviewDialog } from "./review-dialog";
import { SignDialog } from "./sign-dialog";
import { VersionHistory } from "./version-history";

// ProseMirror and the editor UI are only fetched on this page.
const ContractEditor = dynamic(() => import("./contract-editor"), {
  ssr: false,
  loading: () => (
    <p className="text-sm text-muted-foreground" role="status">
      Loading editor…
    </p>
  ),
});

const STEPS: ContractStatus[] = ["draft", "in_review", "approved", "signed", "active"];

function Stepper({ status }: { status: ContractStatus }) {
  const idx = STEPS.indexOf(status);
  return (
    <ol
      aria-label="Contract status"
      className="inline-flex flex-wrap gap-1 rounded-3xl bg-muted p-1 text-sm"
      data-testid="status-stepper"
    >
      {STEPS.map((s, i) => (
        <li
          key={s}
          aria-current={i === idx ? "step" : undefined}
          className={cn(
            "rounded-full px-4 py-1.5 transition-colors",
            i === idx
              ? "bg-card font-semibold text-foreground shadow-sm"
              : i < idx
                ? "text-foreground"
                : "text-muted-foreground",
          )}
        >
          <span className="sr-only">
            {i < idx ? "Completed: " : i === idx ? "Current: " : "Upcoming: "}
          </span>
          {STATUS_LABEL[s]}
        </li>
      ))}
    </ol>
  );
}

export function ContractView({
  contractId,
  reviewerId = null,
}: {
  contractId: string;
  /** Set when the page was opened from a reviewer invite link. */
  reviewerId?: string | null;
}) {
  const { why, whyNotEdit } = useAccess();
  const [contract, setContract] = useState<Contract | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [relatedKey, setRelatedKey] = useState(0);
  const [showSign, setShowSign] = useState(false);
  // After signing, the dialog and the Sign button are gone: move focus to the signature and say so.
  const [justSigned, setJustSigned] = useState<string | null>(null);
  useEffect(() => {
    if (justSigned) document.getElementById("sig-h")?.focus();
  }, [justSigned]);
  const [showAmend, setShowAmend] = useState(false);
  const [showRenew, setShowRenew] = useState(false);
  const [showReview, setShowReview] = useState(false);
  const [rule, setRule] = useState<ApprovalRule | null>(null);
  const publish = useGuide((g) => g.publish);
  const needsApproval = rule?.required ?? false;
  // The API refuses to approve a flagged contract without `order:approve`; say so before the click.
  const approveBlocked = needsApproval ? why("order:approve") : undefined;
  const reviewGuide = useGuideProps(contract?.status === "draft" && !!rule);
  const signGuide = useGuideProps(contract?.status === "approved");

  // The approval rule is recomputed from the order, so it is fetched, never assumed.
  const approvalId = contract?.id;
  const approvalRev = contract?.rev;
  useEffect(() => {
    if (!approvalId) return;
    let off = false;
    apiFetch<ApprovalRule>(`/api/v1/contracts/${approvalId}/approval`)
      .then((r) => {
        if (!off) setRule(r);
      })
      .catch(() => {});
    return () => {
      off = true;
    };
  }, [approvalId, approvalRev]);
  useEffect(() => {
    if (contract && order)
      publish({
        orderId: order.id,
        orderNumber: order.number,
        stage: orderStage(order, contract.status),
      });
  }, [contract, order, publish]);

  /** No approval needed: go straight to signing. Approves, then opens the signature dialog. */
  async function signNow() {
    await transition("approved");
    setShowSign(true);
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const c = await apiFetch<Contract>(`/api/v1/contracts/${contractId}`);
        const [o, a] = await Promise.all([
          apiFetch<Order>(`/api/v1/orders/${c.orderId}`),
          apiFetch<Account>(`/api/v1/accounts/${c.accountId}`),
        ]);
        if (cancelled) return;
        setContract(c);
        setOrder(o);
        setAccount(a);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load contract");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [contractId]);

  const onSaved = useCallback((c: Contract) => {
    setContract(c);
    setRelatedKey((k) => k + 1);
  }, []);

  const reviewer = (contract?.reviewers ?? []).find((r) => r.id === reviewerId);

  async function transition(to: "draft" | "in_review" | "approved") {
    if (!contract) return;
    setBusy(true);
    setActionError(null);
    try {
      setContract(
        await apiFetch<Contract>(`/api/v1/contracts/${contract.id}/transition`, {
          method: "POST",
          body: { to, ...(reviewer ? { reviewerId: reviewer.id } : {}) },
        }),
      );
    } catch (e) {
      setActionError(
        e instanceof ApiClientError || e instanceof Error ? e.message : "Could not change status",
      );
    } finally {
      setBusy(false);
    }
  }

  if (error && !contract) {
    return (
      <>
        <Breadcrumbs
          items={[
            { label: "Quote-to-Cash" },
            { label: "Contracts", href: "/quote-to-cash/contracts" },
            { label: "Not found" },
          ]}
        />
        <p role="alert" className="text-danger">
          {error}
        </p>
      </>
    );
  }
  if (!contract)
    return (
      <p role="status" className="text-muted-foreground">
        Loading contract…
      </p>
    );

  const crumbs = [
    { label: account?.name ?? "Account", href: `/quote-to-cash/accounts/${contract.accountId}` },
    { label: order?.number ?? "Order", href: `/quote-to-cash/orders/${contract.orderId}` },
    { label: contract.number },
  ];
  const locked = isLocked(contract.status);
  const saveFirst = dirty ? "Save your changes first." : undefined;

  return (
    <>
      <Breadcrumbs items={crumbs} />
      <RecordHeader
        title={`${contract.kind === "amendment" ? "Amendment contract" : "Contract"} ${contract.number}`}
        status={<StatusChip status={STATUS_LABEL[contract.status]} />}
        meta={
          <>
            Master Services Agreement and Order Form for{" "}
            <Link
              href={`/quote-to-cash/orders/${contract.orderId}`}
              className="text-link underline"
            >
              {order?.number}
            </Link>
            . Owner {userName(contract.ownerId)}. Version {contract.version}, updated{" "}
            {formatWhen(contract.updatedAt)}.
          </>
        }
        actions={
          <>
            <OwnerControl kind="contract" id={contract.id} ownerId={contract.ownerId} />
            {contract.kind === "master" &&
            ["draft", "in_review", "approved"].includes(contract.status) ? (
              <DeleteRecord
                kind="contract"
                id={contract.id}
                label={contract.number}
                after="/quote-to-cash/contracts"
              />
            ) : null}
            {contract.status === "draft" ? (
              <Button
                onClick={() => setShowReview(true)}
                disabled={busy || dirty}
                blockedReason={whyNotEdit("contract", contract.ownerId)}
                title={saveFirst}
                {...reviewGuide}
              >
                <Send aria-hidden className="size-4" />
                {needsApproval ? "Send for approval" : "Send for review"}
              </Button>
            ) : null}
            {contract.status === "draft" && rule && !needsApproval ? (
              <Button
                variant="outline"
                onClick={() => void signNow()}
                disabled={busy || dirty}
                blockedReason={whyNotEdit("contract", contract.ownerId)}
                title={saveFirst}
              >
                <PenLine aria-hidden className="size-4" />
                Send for signature
              </Button>
            ) : null}
            {contract.status === "in_review" ? (
              <>
                <Button variant="outline" onClick={() => setShowReview(true)} disabled={busy}>
                  <UserPlus aria-hidden className="size-4" />
                  Invite reviewer
                </Button>
                <Button
                  variant="outline"
                  onClick={() => void transition("draft")}
                  disabled={busy || dirty}
                  title={saveFirst}
                >
                  Back to draft
                </Button>
                <Button
                  onClick={() => void transition("approved")}
                  disabled={busy || dirty}
                  blockedReason={approveBlocked}
                  title={saveFirst}
                  aria-describedby={approveBlocked ? "approve-blocked" : undefined}
                >
                  Approve
                </Button>
              </>
            ) : null}
            {contract.status === "approved" ? (
              <>
                <Button
                  variant="outline"
                  onClick={() => void transition("in_review")}
                  disabled={busy}
                >
                  Reopen for review
                </Button>
                <Button onClick={() => setShowSign(true)} disabled={busy} {...signGuide}>
                  <PenLine aria-hidden className="size-4" />
                  Sign
                </Button>
              </>
            ) : null}
            {contract.status === "active" && contract.kind === "master" ? (
              <Button
                onClick={() => setShowAmend(true)}
                blockedReason={whyNotEdit("contract", contract.ownerId)}
                aria-describedby={
                  whyNotEdit("contract", contract.ownerId) ? "amend-blocked" : undefined
                }
              >
                <FilePenLine aria-hidden className="size-4" />
                Amend
              </Button>
            ) : null}
            {contract.status === "active" &&
            contract.kind === "master" &&
            !contract.renewedByContractId ? (
              <Button
                variant="outline"
                onClick={() => setShowRenew(true)}
                blockedReason={whyNotEdit("contract", contract.ownerId)}
                aria-describedby={
                  whyNotEdit("contract", contract.ownerId) ? "amend-blocked" : undefined
                }
              >
                <RefreshCw aria-hidden className="size-4" />
                Renew
              </Button>
            ) : null}
            {contract.renewedByContractId ? (
              <Button asChild variant="outline">
                <Link href={`/quote-to-cash/contracts/${contract.renewedByContractId}`}>
                  <RefreshCw aria-hidden className="size-4" />
                  Open the renewal
                </Link>
              </Button>
            ) : null}
          </>
        }
      />

      <div className="mt-4">
        <Stepper status={contract.status} />
      </div>
      {contract.status === "active" &&
      contract.kind === "master" &&
      whyNotEdit("contract", contract.ownerId) ? (
        <p id="amend-blocked" className="mt-3 text-sm text-muted-foreground">
          {whyNotEdit("contract", contract.ownerId)} Amending changes the assets this contract
          created, and renewing starts its next term.
        </p>
      ) : null}
      {contract.status === "in_review" && approveBlocked ? (
        <p id="approve-blocked" className="mt-3 text-sm text-muted-foreground">
          {approveBlocked} A Sales Manager or System Administrator approves this contract; switch
          with Run as to play that part.
        </p>
      ) : null}
      <div aria-live="polite" className="mt-3 min-h-5 text-sm">
        {actionError ? (
          <p role="alert" className="text-danger">
            {actionError}
          </p>
        ) : null}
        {justSigned && contract.signature ? (
          <p className="text-muted-foreground" data-testid="signed-notice">
            Signed by {justSigned}. The contract is now{" "}
            {STATUS_LABEL[contract.status].toLowerCase()}.
          </p>
        ) : null}
        {dirty && (contract.status === "draft" || contract.status === "in_review") ? (
          <p className="text-muted-foreground">Save a version before changing status.</p>
        ) : null}
      </div>
      {reviewer ? (
        <p
          role="status"
          className="mt-2 rounded-md border border-border bg-muted p-3 text-sm"
          data-testid="reviewer-banner"
        >
          You are viewing this as reviewer <strong>{reviewer.name}</strong> ({reviewer.email}).
          {contract.status === "in_review"
            ? " Approving records the approval under your name."
            : null}
        </p>
      ) : null}
      {contract.status === "draft" && rule ? (
        <p
          role="status"
          className="mt-2 rounded-md border border-border bg-muted p-3 text-sm"
          data-testid="approval-note"
        >
          {needsApproval ? (
            <>
              <strong>Approval is required before signing.</strong> {rule.reasons.join(" ")}
            </>
          ) : (
            <>
              <strong>No approval needed.</strong> Send it for review, or go straight to signature.
            </>
          )}
        </p>
      ) : null}
      {contract.status === "approved" ? (
        <p role="status" className="mt-2 rounded-md border border-border bg-muted p-3 text-sm">
          Approved. The document is read-only. Reopen for review to edit it.
        </p>
      ) : null}
      {locked ? (
        <p role="status" className="mt-2 rounded-md border border-border bg-muted p-3 text-sm">
          This contract is {STATUS_LABEL[contract.status].toLowerCase()} and locked. Edits are no
          longer possible
          {contract.kind === "master" ? ". To change it, start an amendment." : "."}
        </p>
      ) : null}
      {contract.kind === "amendment" ? (
        <p
          role="status"
          className="mt-2 rounded-md border border-border bg-muted p-3 text-sm"
          data-testid="amendment-banner"
        >
          Amendment to{" "}
          <Link
            href={`/quote-to-cash/contracts/${contract.parentContractId}`}
            className="text-link underline"
          >
            the signed contract
          </Link>
          {contract.amendmentId ? (
            <>
              {" "}
              (
              <Link
                href={`/quote-to-cash/amendments/${contract.amendmentId}`}
                className="text-link underline"
              >
                amendment record
              </Link>
              )
            </>
          ) : null}
          . Edits you make appear as redlines against the signed text.
        </p>
      ) : null}

      <div className="mt-5">
        <ContractEditor
          contract={contract}
          onSaved={onSaved}
          onDirtyChange={setDirty}
          header={<ContractLetterhead contract={contract} orderNumber={order?.number} />}
          footer={<SignatureBlock contract={contract} account={account} />}
        />
      </div>

      <div className="mt-8 grid gap-6 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_20rem]">
        <VersionHistory contract={contract} />
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-6">
          <SignaturePanel contract={contract} />
          <RelatedRecords type="contract" id={contract.id} refreshKey={relatedKey} />
          <ObligationsPanel kind="contract" id={contract.id} />
          <ActivityPanel kind="contract" id={contract.id} refreshKey={relatedKey} />
          <section
            aria-labelledby="history-h"
            className="rounded-xl border border-border bg-card p-4"
          >
            <h2 id="history-h" className="text-base font-semibold">
              Status history
            </h2>
            <ol className="mt-2 grid gap-1.5 text-sm">
              {contract.history.map((h, i) => (
                <li key={i}>
                  <span className="font-medium">{STATUS_LABEL[h.to]}</span>{" "}
                  <span className="text-muted-foreground">
                    by {h.by}, {formatWhen(h.at)}
                  </span>
                </li>
              ))}
            </ol>
          </section>
          <AuditTrail contract={contract} />
        </div>
      </div>

      {showSign ? (
        <SignDialog
          contract={contract}
          onClose={() => setShowSign(false)}
          onSigned={(c) => {
            setContract(c);
            setRelatedKey((k) => k + 1);
            setShowSign(false);
            setJustSigned(c.signature?.name ?? "the signer");
          }}
        />
      ) : null}
      {showReview ? (
        <ReviewDialog
          contract={contract}
          accountName={account?.name ?? "the customer"}
          onClose={() => setShowReview(false)}
          onChange={(c) => {
            setContract(c);
            setRelatedKey((k) => k + 1);
          }}
        />
      ) : null}
      {showRenew ? <RenewDialog contract={contract} onClose={() => setShowRenew(false)} /> : null}
      {showAmend ? <AmendDialog contract={contract} onClose={() => setShowAmend(false)} /> : null}
    </>
  );
}
