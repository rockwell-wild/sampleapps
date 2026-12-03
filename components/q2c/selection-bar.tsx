"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

export interface SelectionAction {
  id: string;
  label: string;
  /** Runs the action and returns a short result message. */
  run: () => Promise<string> | string;
}

/**
 * The action bar for a small list that is not a full data table (related records, dashboard
 * tables). Shows the count, the actions, and the result of the last action.
 */
export function SelectionBar({
  count,
  actions,
  onClear,
  testId,
}: {
  count: number;
  actions: SelectionAction[];
  onClear: () => void;
  testId: string;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  async function run(a: SelectionAction) {
    setBusy(true);
    try {
      setMessage(await a.run());
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "That did not work.");
    } finally {
      setBusy(false);
    }
  }
  if (count === 0 && !message) return null;
  return (
    <div className="mt-2 text-sm" data-testid={testId}>
      {count > 0 ? (
        <div
          role="region"
          aria-label="Actions for selected items"
          className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-muted px-3 py-2"
        >
          <span aria-live="polite">{count} selected</span>
          {actions.map((a) => (
            <Button
              key={a.id}
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void run(a)}
            >
              {a.label}
            </Button>
          ))}
          <Button size="sm" variant="ghost" onClick={onClear}>
            Clear
          </Button>
        </div>
      ) : null}
      {message ? (
        <p role="status" className="mt-2" data-testid={`${testId}-result`}>
          {message}
        </p>
      ) : null}
    </div>
  );
}
