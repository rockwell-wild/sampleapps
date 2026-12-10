"use client";

import { useState, useSyncExternalStore } from "react";
import { UserCog } from "lucide-react";
import { apiFetch } from "@/lib/api/client";
import { DEFAULT_ACCESS } from "@/lib/access/model";
import { cn } from "@/lib/utils";
import type { AccessView } from "./use-access";

const PHONE = "(max-width: 639px)";
/** True on phone-width screens. Server and first paint assume false. */
export function usePhone(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(PHONE);
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia(PHONE).matches,
    () => false,
  );
}

/**
 * Run as: act as another profile to see what they can do. Every API call, the assistant included, is then
 * checked against that profile. It is a simulation for the demo, so it is always open: it is how you get back.
 */
export function RunAs({ access }: { access: AccessView | null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Fixed width beside the other top-bar buttons, with a same-size slot while the access state loads, so the bar
  // wraps (or not) the same way before and after it arrives.
  if (!access) return <div aria-hidden className="hidden h-8 sm:block sm:w-80" />;
  const elevated = access.user === DEFAULT_ACCESS.user;

  async function change(user: string) {
    setBusy(true);
    setError(null);
    try {
      await apiFetch("/api/v1/access", {
        method: "PUT",
        body: { user, sets: access!.sets },
      });
      // Every page holds data it already loaded, so start fresh as the new profile.
      window.location.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not switch");
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center gap-2">
      {error ? (
        <span role="alert" className="text-sm text-danger">
          {error}
        </span>
      ) : null}
      <label
        className={cn(
          "inline-flex h-8 items-center gap-1.5 rounded-full border bg-card pl-3 pr-1 text-sm sm:w-80",
          elevated ? "border-border" : "border-[var(--warning)]",
        )}
      >
        <UserCog aria-hidden className="size-4 text-muted-foreground" />
        <span className="max-sm:sr-only">Run as</span>
        <select
          aria-label="Run as"
          data-testid="run-as"
          value={access.user}
          disabled={busy}
          onChange={(e) => void change(e.target.value)}
          className="h-7 min-w-0 max-w-[14rem] rounded-full bg-transparent pr-1 text-sm font-medium focus-visible:outline-2 sm:max-w-none sm:flex-1"
        >
          {access.users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}, {access.profiles.find((p) => p.id === u.profile)?.label ?? u.profile}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

/** A thin reminder under the top bar while running as anything but the administrator. */
export function RunAsBanner({ access }: { access: AccessView | null }) {
  if (!access || access.user === DEFAULT_ACCESS.user) return null;
  const label = access.profiles.find((p) => p.id === access.profile)?.label ?? access.profile;
  const name = access.users.find((u) => u.id === access.user)?.name ?? "";
  return (
    <p
      role="status"
      data-testid="run-as-banner"
      className="border-b border-border bg-muted px-4 py-1.5 text-sm sm:px-6"
    >
      Running as <strong>{name}</strong>, {label}
      {access.sets.length ? ` with ${access.sets.length} permission set(s)` : ""}. Actions this
      profile may not take are refused. Switch back to System Administrator with Run as.
    </p>
  );
}
