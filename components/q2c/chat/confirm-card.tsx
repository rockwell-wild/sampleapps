"use client";

import { useEffect, useState } from "react";
import { ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import { useApiLog } from "@/lib/api/log-store";
import type { ApiLogEvent } from "@/lib/api/types";
import type { ActionView, PendingCard } from "@/lib/chat/types";
import { RecordCard } from "./record-card";

const LABEL: Record<ActionView["status"], string> = {
  pending: "Waiting for your confirmation",
  confirmed: "Confirmed",
  cancelled: "Cancelled",
  expired: "Expired",
  failed: "Could not be completed",
};

/**
 * Sign and amend actions never run on the assistant's say-so. This card is the only way to run
 * one: the click below calls the server, which executes it through the same handlers as the UI.
 */
export function ConfirmCard({ pending }: { pending: PendingCard }) {
  const [view, setView] = useState<ActionView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The conversation can be reloaded long after the question was asked: ask the server for the current state.
  useEffect(() => {
    let cancelled = false;
    apiFetch<ActionView>(`/api/v1/chat/actions/${pending.actionId}`)
      .then((v) => !cancelled && setView(v))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [pending.actionId]);

  const status = view?.status ?? "pending";
  // Expiry is decided by the server (GET returns "expired"); the card never trusts its own clock.
  const expired = status === "expired";

  async function decide(decision: "confirm" | "cancel") {
    setBusy(true);
    setError(null);
    try {
      const r = await apiFetch<{ action: ActionView; events: ApiLogEvent[] }>(
        `/api/v1/chat/actions/${pending.actionId}`,
        { method: "POST", body: { decision } },
      );
      setView(r.action);
      // Calls the server made on the user's behalf appear in the API panel as chatbot calls.
      for (const e of r.events) useApiLog.getState().push({ ...e, source: "chatbot" });
    } catch (e) {
      if (
        e instanceof ApiClientError &&
        e.body?.error.details &&
        typeof e.body.error.details === "object"
      ) {
        setView(e.body.error.details as ActionView);
      }
      setError(e instanceof Error ? e.message : "Could not complete the action");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="rounded-lg border-2 border-primary bg-card p-3 text-sm"
      data-testid="confirm-card"
      data-status={expired ? "expired" : status}
      aria-label={`Confirmation: ${pending.summary}`}
    >
      <h3 className="flex items-center gap-2 font-semibold">
        <ShieldAlert aria-hidden className="size-4" />
        {pending.summary}
      </h3>
      <ul className="mt-1.5 grid gap-0.5 text-xs">
        {pending.facts.map((f) => (
          <li key={f}>{f}</li>
        ))}
      </ul>
      <p className="mt-2 text-xs font-medium" role="status" data-testid="confirm-status">
        {LABEL[status]}
      </p>
      {status === "pending" && !expired ? (
        <div className="mt-2 flex gap-2">
          <Button size="sm" onClick={() => void decide("confirm")} disabled={busy}>
            {busy ? "Working…" : "Confirm"}
          </Button>
          <Button size="sm" variant="outline" onClick={() => void decide("cancel")} disabled={busy}>
            Cancel
          </Button>
        </div>
      ) : null}
      {view?.error ? (
        <p role="alert" className="mt-2 text-xs text-danger">
          {view.error.message}
        </p>
      ) : null}
      {error && !view?.error ? (
        <p role="alert" className="mt-2 text-xs text-danger">
          {error}
        </p>
      ) : null}
      {expired ? (
        <p className="mt-1 text-xs text-muted-foreground">
          Ask the assistant again to get a fresh confirmation.
        </p>
      ) : null}
      {view?.card ? (
        <div className="mt-2">
          <RecordCard card={view.card} />
        </div>
      ) : null}
    </section>
  );
}
