"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Download, Globe, Handshake, RotateCcw, Table2 } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { DevicesCard } from "@/components/q2c/workspace/devices-card";
import { useWorkspace } from "@/components/q2c/workspace/use-workspace";
import { useAccess } from "@/components/q2c/access/use-access";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api/client";
import { updateSettings, useSettings, type Settings } from "@/lib/q2c/settings";
import { useToasts } from "@/lib/q2c/toasts";
import { cn } from "@/lib/utils";

function Card({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="rounded-2xl border border-border bg-card p-5">
      <h2 id={id} className="text-base font-semibold">
        {title}
      </h2>
      {hint ? <p className="mt-1 text-sm text-muted-foreground">{hint}</p> : null}
      <div className="mt-4 flex flex-col gap-4">{children}</div>
    </section>
  );
}

function Segmented<K extends "theme" | "density">({
  legend,
  name,
  value,
  options,
}: {
  legend: string;
  name: K;
  value: Settings[K];
  options: Array<{ value: Settings[K]; label: string }>;
}) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium">{legend}</legend>
      <div className="inline-flex rounded-full bg-muted p-1">
        {options.map((o) => (
          <label
            key={o.value}
            className={cn(
              "relative cursor-pointer rounded-full px-4 py-1.5 text-sm has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--ring)]",
              value === o.value
                ? "bg-card font-semibold shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={value === o.value}
              onChange={() => updateSettings({ [name]: o.value } as Partial<Settings>)}
              className="absolute inset-0 cursor-pointer opacity-0"
            />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <p className="text-sm text-muted-foreground">{hint}</p>
      </div>
      <input
        id={id}
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-1 size-5 shrink-0 accent-[var(--primary)]"
      />
    </div>
  );
}

const SHORTCUTS: Array<[string, string]> = [
  ["Ctrl or Cmd + K", "Open search from any Quote-to-Cash page"],
  ["Up and Down", "Move through search results"],
  ["Enter", "Open the highlighted result"],
  ["Esc", "Close search, dialogs and panels"],
  ["Ctrl or Cmd + Enter", "Save a note"],
];

export function SettingsView() {
  const s = useSettings();
  const { can, why } = useAccess();
  const shared = useWorkspace((w) => w.shared);
  const push = useToasts((t) => t.push);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  const [loading, setLoading] = useState<"portfolio" | "large-order" | "deals" | null>(null);
  const [sampleError, setSampleError] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  async function exportAll() {
    setBusy(true);
    setError(null);
    try {
      const data = await apiFetch<unknown>("/api/v1/export");
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "quote-to-cash-export.json";
      a.click();
      URL.revokeObjectURL(url);
      push({ message: "Exported your demo data as JSON." });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Export failed");
    } finally {
      setBusy(false);
    }
  }

  async function loadSample(kind: "portfolio" | "large-order" | "deals") {
    setLoading(kind);
    setSampleError(null);
    try {
      const r = await apiFetch<{ accountIds: string[]; orderIds: string[] }>("/api/v1/samples", {
        method: "POST",
        body: { kind },
      });
      push({
        message:
          kind === "portfolio"
            ? "Loaded the multi-currency portfolio."
            : kind === "deals"
              ? "Loaded the closed-won deals."
              : "Loaded a 240 line order.",
      });
      router.push(
        kind === "large-order"
          ? `/quote-to-cash/orders/${r.orderIds[0]}/sheet`
          : kind === "deals"
            ? "/quote-to-cash/contracts"
            : "/quote-to-cash/orders",
      );
    } catch (e) {
      setSampleError(e instanceof Error ? e.message : "Could not load the example");
      setLoading(null);
    }
  }

  async function resetAll() {
    if (
      !window.confirm(
        shared
          ? "Reset to blank? This deletes every record in this shared workspace, including the example data, on every device that has joined it."
          : "Reset to blank? This deletes every record in your session, including the example data. Other visitors are not affected.",
      )
    )
      return;
    setResetting(true);
    setResetError(null);
    try {
      await apiFetch("/api/v1/session/reset", { method: "POST" });
      router.push("/quote-to-cash/accounts");
    } catch (e) {
      setResetError(e instanceof Error ? e.message : "Reset failed");
      setResetting(false);
    }
  }

  function resetViews() {
    try {
      for (const k of Object.keys(localStorage))
        if (k.startsWith("q2c:view:")) localStorage.removeItem(k);
    } catch {
      /* nothing saved */
    }
    push({ message: "Saved list views cleared. Lists open with their defaults." });
  }

  return (
    <>
      <Breadcrumbs items={[{ label: "Quote-to-Cash" }, { label: "Settings" }]} />
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
      <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
        Preferences are saved in this browser only. Your demo records stay in your session and are
        never tied to an account.
      </p>
      <div className="mt-4 grid max-w-5xl items-start gap-4 lg:grid-cols-2">
        <Card title="Appearance">
          <Segmented
            legend="Theme"
            name="theme"
            value={s.theme}
            options={[
              { value: "system", label: "System" },
              { value: "light", label: "Light" },
              { value: "dark", label: "Dark" },
            ]}
          />
          <Segmented
            legend="Default list density"
            name="density"
            value={s.density}
            options={[
              { value: "comfortable", label: "Comfortable" },
              { value: "compact", label: "Compact" },
            ]}
          />
          <div>
            <Button variant="outline" size="sm" onClick={resetViews}>
              <RotateCcw aria-hidden className="size-4" />
              Reset saved list views
            </Button>
            <p className="mt-2 text-sm text-muted-foreground">
              Clears the sort, filter and column choices each list remembers.
            </p>
          </div>
        </Card>
        <Card
          title="Guidance"
          hint="Most people follow the highlighted path. Turn it off to explore freely."
        >
          <Toggle
            label="Guided path"
            hint="Highlights the one recommended next action, and the next step in the flow bar."
            checked={s.guidedPath}
            onChange={(guidedPath) => updateSettings({ guidedPath })}
          />
        </Card>
        <Card
          title="Panels"
          hint="Hide what you do not need. Both come back when you turn them on."
        >
          <Toggle
            label="Assistant"
            hint="The chat button in the top bar and its drawer."
            checked={s.assistant}
            onChange={(assistant) => updateSettings({ assistant })}
          />
          <Toggle
            label="API panel"
            hint="The live log of every API call the app makes."
            checked={s.apiPanel}
            onChange={(apiPanel) => updateSettings({ apiPanel })}
          />
        </Card>
        <Card
          title="Example data"
          hint="Add ready-made records to explore. Each loads once per session; use Reset to blank to start over. Everything is fictional."
        >
          <div className="flex flex-col gap-4">
            <div>
              <Button
                variant="outline"
                size="sm"
                disabled={loading !== null}
                onClick={() => void loadSample("portfolio")}
              >
                <Globe aria-hidden className="size-4" />
                Load multi-currency portfolio
              </Button>
              <p className="mt-2 text-sm text-muted-foreground">
                Customers in Japan (JPY), Germany (EUR) and the UK (GBP) with signed contracts and
                assets, a renewal due soon, a note and a task, plus a US prospect with a draft
                order.
              </p>
            </div>
            <div>
              <Button
                variant="outline"
                size="sm"
                disabled={loading !== null}
                onClick={() => void loadSample("deals")}
              >
                <Handshake aria-hidden className="size-4" />
                Load closed-won deals
              </Button>
              <p className="mt-2 text-sm text-muted-foreground">
                Six signed deals with their negotiated discounts, two contracts waiting in review
                and approved, two signed amendments and one open. Smart Price uses these as
                evidence.
              </p>
            </div>
            <div>
              <Button
                variant="outline"
                size="sm"
                disabled={loading !== null}
                onClick={() => void loadSample("large-order")}
              >
                <Table2 aria-hidden className="size-4" />
                Load a 240 line order
              </Button>
              <p className="mt-2 text-sm text-muted-foreground">
                A draft order across the whole catalog, opened in the pricing sheet.
              </p>
            </div>
            {sampleError ? (
              <p role="alert" className="text-sm text-danger">
                {sampleError}
              </p>
            ) : null}
          </div>
        </Card>
        <Card
          title="Your data"
          hint="Everything in this demo session as one JSON file: accounts, orders, contracts, assets, amendments, tasks and notes. Records in the recycle bin are not included."
        >
          <div>
            <Button variant="outline" size="sm" onClick={() => void exportAll()} disabled={busy}>
              <Download aria-hidden className="size-4" />
              Export all data
            </Button>
            {error ? (
              <p role="alert" className="mt-2 text-sm text-danger">
                {error}
              </p>
            ) : null}
          </div>
        </Card>
        <Card
          title="Devices"
          hint="Open the same records and notes on your phone and laptop, or demo two people at once. Each device keeps its own Run as, so one can be a rep and the other a manager."
        >
          <DevicesCard />
        </Card>
        <Card
          title="Reset to blank"
          hint={
            shared
              ? "Deletes every record in this shared workspace, on every device that has joined it, and starts empty. Export first if you want a copy."
              : "Deletes every record in your session, including the example data, and starts empty. Other visitors are not affected. Export first if you want a copy."
          }
        >
          <div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void resetAll()}
              disabled={resetting}
              blockedReason={
                shared && !can("setup:manage")
                  ? `${why("setup:manage")} On a shared workspace a reset clears every device, so it needs a System Administrator.`
                  : undefined
              }
              data-testid="reset-blank"
            >
              <RotateCcw aria-hidden className="size-4" />
              Reset to blank
            </Button>
            {resetError ? (
              <p role="alert" className="mt-2 text-sm text-danger">
                {resetError}
              </p>
            ) : null}
          </div>
        </Card>
        <Card title="Keyboard shortcuts">
          <dl className="grid gap-2 text-sm sm:grid-cols-[auto_1fr] sm:gap-x-6">
            {SHORTCUTS.map(([k, d]) => (
              <div key={k} className="contents">
                <dt>
                  <kbd className="rounded border border-border px-1.5 py-0.5 text-xs">{k}</kbd>
                </dt>
                <dd className="text-muted-foreground">{d}</dd>
              </div>
            ))}
          </dl>
        </Card>
      </div>
    </>
  );
}
