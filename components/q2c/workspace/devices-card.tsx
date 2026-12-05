"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { LogOut, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api/client";
import { QrCode } from "./qr";
import { WORKSPACE_SHARED, useWorkspace } from "./use-workspace";

/** Settings: put a second device on this workspace with a one-time code, or leave one you joined. */
export function DevicesCard() {
  const { shared, peers } = useWorkspace();
  const [code, setCode] = useState<{ code: string; expires: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!code) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [code]);

  async function share() {
    setBusy(true);
    setError(null);
    try {
      const r = await apiFetch<{ code: string; expiresInSeconds: number }>(
        "/api/v1/workspace/share",
        { method: "POST" },
      );
      setCode({ code: r.code, expires: Date.now() + r.expiresInSeconds * 1000 });
      useWorkspace.setState({ shared: true });
      window.dispatchEvent(new Event(WORKSPACE_SHARED));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create a code");
    } finally {
      setBusy(false);
    }
  }

  async function leave() {
    setBusy(true);
    setError(null);
    try {
      await apiFetch("/api/v1/workspace/leave", { method: "POST" });
      window.location.replace(`${window.location.origin}/quote-to-cash/accounts`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not leave");
      setBusy(false);
    }
  }

  const left = code ? Math.max(0, Math.round((code.expires - now) / 1000)) : 0;
  const link = code ? `${window.location.origin}/quote-to-cash/join?code=${code.code}` : "";
  return (
    <div className="flex flex-col gap-4" data-testid="devices-card">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={() => void share()} disabled={busy}>
          <Smartphone aria-hidden className="size-4" />
          {code ? "New code" : "Share with another device"}
        </Button>
        <Button asChild variant="outline" size="sm">
          <Link href="/quote-to-cash/join">Join a workspace</Link>
        </Button>
        {shared ? (
          <Button variant="outline" size="sm" onClick={() => void leave()} disabled={busy}>
            <LogOut aria-hidden className="size-4" />
            Leave this workspace
          </Button>
        ) : null}
      </div>
      {code ? (
        <div className="flex flex-wrap items-center gap-4" data-testid="join-code">
          <QrCode value={link} label={`QR code that opens the join page with code ${code.code}`} />
          <div className="text-sm">
            <p>
              On the other device open the QR code, or go to Settings, Join a workspace and type:
            </p>
            <p className="my-2 font-mono text-2xl tracking-widest" data-testid="join-code-value">
              {code.code}
            </p>
            <p className="text-muted-foreground">
              {left > 0
                ? `Works once, for ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} more.`
                : "This code has expired. Choose New code."}
            </p>
          </div>
        </div>
      ) : null}
      {shared ? (
        <p className="text-sm text-muted-foreground" data-testid="devices-status">
          This workspace is shared.{" "}
          {peers.length > 0
            ? `Also here: ${[...new Set(peers.map((p) => p.name))].join(", ")}.`
            : "No other device is open right now."}{" "}
          Each device chooses its own Run as.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
