"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { useState } from "react";
import {
  Boxes,
  FileSignature,
  ListChecks,
  Home,
  LayoutDashboard,
  Settings as SettingsIcon,
  Trash2,
  ListOrdered,
  PackageCheck,
  RotateCcw,
  UserRound,
  Wrench,
  ClipboardCheck,
  Play,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { apiFetch } from "@/lib/api/client";
import { usePanelInsets } from "@/components/q2c/api-panel/panel-insets";
import { DemoPlayer } from "@/components/q2c/demo-player";
import { useDemo } from "@/lib/q2c/demo";
import { JourneyBar } from "@/components/q2c/journey-bar";
import { AboutDrawer } from "@/components/about/about-drawer";
import { ChatDrawer, ChatToggle } from "@/components/q2c/chat/chat-drawer";
import { CommandPalette } from "@/components/q2c/command-palette";
import { Toaster } from "@/components/q2c/toaster";
import { useSettings } from "@/lib/q2c/settings";
import { cn } from "@/lib/utils";

// The API call panel is only needed once there is something to inspect, so it loads after first paint.
const ApiPanel = dynamic(
  () => import("@/components/q2c/api-panel/api-panel").then((m) => m.ApiPanel),
  {
    ssr: false,
  },
);

const NAV = [
  { href: "/quote-to-cash", label: "Overview", icon: LayoutDashboard, ready: true },
  { href: "/quote-to-cash/accounts", label: "Accounts", icon: UserRound, ready: true },
  { href: "/quote-to-cash/orders", label: "Orders", icon: ListOrdered, ready: true },
  { href: "/quote-to-cash/catalog", label: "Catalog", icon: Boxes, ready: true },
  { href: "/quote-to-cash/contracts", label: "Contracts", icon: FileSignature, ready: true },
  { href: "/quote-to-cash/assets", label: "Assets", icon: PackageCheck, ready: true },
  { href: "/quote-to-cash/amendments", label: "Amendments", icon: Wrench, ready: true },
  { href: "/quote-to-cash/obligations", label: "Obligations", icon: ClipboardCheck, ready: true },
  { href: "/quote-to-cash/tasks", label: "Tasks", icon: ListChecks, ready: true },
  { href: "/quote-to-cash/bin", label: "Recycle bin", icon: Trash2, ready: true },
  { href: "/quote-to-cash/settings", label: "Settings", icon: SettingsIcon, ready: true },
] as const;

export function QtcShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const settings = useSettings();
  const panelInsets = usePanelInsets();
  const insets = settings.apiPanel ? panelInsets : undefined;

  async function reset() {
    if (
      !window.confirm(
        "Reset to blank? This deletes every record in your session, including the example data. Other visitors are not affected.",
      )
    )
      return;
    setResetting(true);
    setResetError(null);
    try {
      await apiFetch("/api/v1/session/reset", { method: "POST" });
      // Full reload so every client-side cache and component state starts fresh.
      if (pathname === "/quote-to-cash/accounts") window.location.reload();
      else router.push("/quote-to-cash/accounts");
    } catch (e) {
      setResetError(e instanceof Error ? e.message : "Reset failed");
      setResetting(false);
    }
  }

  return (
    <div className="flex min-h-[calc(100vh-4rem)] flex-1 flex-col md:flex-row" style={insets}>
      <aside className="border-b border-border print:hidden md:sticky md:top-0 md:max-h-screen md:w-56 md:shrink-0 md:self-start md:overflow-y-auto md:border-b-0 md:border-r">
        <div className="flex items-center justify-between gap-2 px-4 py-3 md:block">
          <Link href="/" className="flex items-center gap-2 text-sm font-semibold">
            <Home aria-hidden className="size-4" />
            All sample apps
          </Link>
        </div>
        <nav aria-label="Quote-to-Cash" className="px-2 pb-3 md:pb-6">
          <ul className="flex gap-1 relative overflow-x-auto md:flex-col">
            {NAV.map((item) => {
              const active =
                pathname === item.href ||
                (item.href !== "/quote-to-cash" && pathname.startsWith(`${item.href}/`));
              const Icon = item.icon;
              const cls = cn(
                "flex items-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-sm transition-colors",
                active
                  ? "bg-muted font-semibold text-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
                !item.ready && "text-muted-foreground",
              );
              return (
                <li key={item.href}>
                  {item.ready ? (
                    <Link
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      className={cls}
                    >
                      <Icon aria-hidden className="size-4" />
                      {item.label}
                    </Link>
                  ) : (
                    <span aria-disabled="true" className={cn(cls, "cursor-not-allowed")}>
                      <Icon aria-hidden className="size-4" />
                      {item.label}
                      <Badge className="ml-auto">Soon</Badge>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </nav>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="glass sticky top-0 z-30 flex print:hidden flex-wrap items-center justify-end gap-3 border-b border-border px-4 py-2 sm:px-6">
          {resetError ? (
            <p role="alert" className="text-sm text-danger">
              {resetError}
            </p>
          ) : null}
          <CommandPalette />
          <Button
            variant="outline"
            size="sm"
            onClick={() => useDemo.getState().start()}
            data-testid="run-demo"
          >
            <Play aria-hidden className="size-4" />
            <span className="max-sm:sr-only">Run the golden path</span>
          </Button>
          <AboutDrawer app="q2c" iconOnlyOnPhone />
          {settings.assistant ? <ChatToggle /> : null}
          <Button variant="outline" size="sm" onClick={reset} disabled={resetting}>
            <RotateCcw aria-hidden className="size-4" />
            <span className="max-sm:sr-only">Reset to blank</span>
          </Button>
        </div>
        <div className="print:hidden">
          <JourneyBar />
        </div>
        <main id="main" className="min-w-0 flex-1 px-6 py-8 pb-24 print:p-0">
          {children}
        </main>
      </div>
      <div className="print:hidden">
        {settings.apiPanel ? <ApiPanel /> : null}
        {settings.assistant ? <ChatDrawer /> : null}
        <Toaster />
        <DemoPlayer />
      </div>
    </div>
  );
}
