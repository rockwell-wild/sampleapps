"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/components/q2c/access/use-access";
import { apiFetch } from "@/lib/api/client";

/**
 * What to show where a page has nothing to show yet: two buttons that load the example data in place.
 * Loading changes the session's data, so it takes the setup permission; others are told who can do it.
 */
export function LoadExamples({ lead = "There is no data yet." }: { lead?: string }) {
  const { can, why } = useAccess();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load(kind: "deals" | "portfolio") {
    setBusy(kind);
    setError(null);
    try {
      await apiFetch("/api/v1/samples", { method: "POST", body: { kind } });
      // Every list and chart on the page was built from nothing, so start the page again.
      window.location.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the examples");
      setBusy(null);
    }
  }

  const allowed = can("setup:manage");
  return (
    <div className="rounded-xl bg-muted px-4 py-3 text-sm" data-testid="load-examples">
      <p>
        {lead}{" "}
        {allowed
          ? "Load some fictional examples to see it fill in, or start from scratch."
          : (why("setup:manage") ?? "") + " An administrator can load examples."}
      </p>
      {allowed ? (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" onClick={() => void load("deals")} disabled={busy !== null}>
            {busy === "deals" ? "Loading…" : "Load closed-won deals"}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void load("portfolio")}
            disabled={busy !== null}
          >
            {busy === "portfolio" ? "Loading…" : "Load the sample portfolio"}
          </Button>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
