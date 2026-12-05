"use client";

import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api/client";

/** Enter a code from another device. Joining is a button press, never automatic, so a link preview cannot spend the code. */
export function JoinView() {
  const params = useSearchParams();
  const [code, setCode] = useState((params.get("code") ?? "").toUpperCase().slice(0, 6));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function join(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiFetch("/api/v1/workspace/join", { method: "POST", body: { code } });
      // A full load: everything held in memory belongs to the workspace this device just left.
      window.location.replace(`${window.location.origin}/quote-to-cash/orders`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not join");
      setBusy(false);
    }
  }

  return (
    <>
      <Breadcrumbs
        items={[
          { label: "Quote-to-Cash", href: "/quote-to-cash" },
          { label: "Settings", href: "/quote-to-cash/settings" },
          { label: "Join a workspace" },
        ]}
      />
      <h1 className="text-2xl font-semibold">Join a workspace</h1>
      <p className="mt-2 max-w-xl text-sm text-muted-foreground">
        Type the code shown on the other device (Settings, Share with another device). This device
        then works on the same records and notes. What you have here now is left behind, and you can
        come back with Leave this workspace.
      </p>
      <form onSubmit={(e) => void join(e)} className="mt-6 flex max-w-sm flex-col gap-3">
        <label htmlFor="join-code" className="text-sm font-medium">
          Code
        </label>
        <input
          id="join-code"
          data-testid="join-input"
          value={code}
          onChange={(e) =>
            setCode(
              e.target.value
                .toUpperCase()
                .replace(/[^A-Z0-9]/g, "")
                .slice(0, 6),
            )
          }
          autoComplete="off"
          autoCapitalize="characters"
          inputMode="text"
          className="rounded-lg border border-border bg-background px-3 py-2 font-mono text-xl tracking-widest"
        />
        <Button type="submit" disabled={busy || code.length !== 6}>
          Join
        </Button>
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
      </form>
    </>
  );
}
