"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { Fragment, useCallback, useEffect, useState } from "react";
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
  RefreshCw,
  UserRound,
  Wrench,
  ClipboardCheck,
  Play,
  ShieldCheck,
  Shapes,
  BarChart3,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api/client";
import { NAV_CHANGED } from "@/components/q2c/admin/admin-nav-bus";
import { resolveNav, type NavIcon, type ResolvedNavItem } from "@/lib/nav/items";
import { usePanelInsets } from "@/components/q2c/api-panel/panel-insets";
import { DemoPlayer } from "@/components/q2c/demo-player";
import { useDemo } from "@/lib/q2c/demo";
import { JourneyBar } from "@/components/q2c/journey-bar";
import { AboutDrawer } from "@/components/about/about-drawer";
import { ChatDrawer, ChatToggle } from "@/components/q2c/chat/chat-drawer";
import { CommandPalette } from "@/components/q2c/command-palette";
import { RunAs, RunAsBanner, usePhone } from "@/components/q2c/access/run-as";
import { useAccess } from "@/components/q2c/access/use-access";
import { Toaster } from "@/components/q2c/toaster";
import { useWorkspaceSync } from "@/components/q2c/workspace/use-workspace";
import { WorkspaceStrip } from "@/components/q2c/workspace/workspace-strip";
import { useToasts } from "@/lib/q2c/toasts";
import { useSettings } from "@/lib/q2c/settings";
import { cn } from "@/lib/utils";

// The API call panel is only needed once there is something to inspect, so it loads after first paint.
const ApiPanel = dynamic(
  () => import("@/components/q2c/api-panel/api-panel").then((m) => m.ApiPanel),
  {
    ssr: false,
  },
);

/** The permission that lets a visitor see each standard sidebar item. Items not listed are always shown. */
const NAV_PERMISSION: Record<string, string> = {
  overview: "dashboard:read",
  reports: "report:read",
  accounts: "account:read",
  orders: "order:read",
  contracts: "contract:read",
  assets: "asset:read",
  amendments: "amendment:read",
  obligations: "obligation:read",
  tasks: "task:read",
  bin: "data:recycle",
};
const navPermission = (key: string) =>
  key.startsWith("obj:") ? "record:read" : NAV_PERMISSION[key];

const ICONS: Record<NavIcon, typeof Home> = {
  overview: LayoutDashboard,
  reports: BarChart3,
  accounts: UserRound,
  orders: ListOrdered,
  catalog: Boxes,
  contracts: FileSignature,
  assets: PackageCheck,
  amendments: Wrench,
  obligations: ClipboardCheck,
  tasks: ListChecks,
  bin: Trash2,
  settings: SettingsIcon,
  object: Shapes,
};

/** The sidebar as configured under Admin, Navigation. Starts as the default order until it loads. */
function useNavItems(): ResolvedNavItem[] {
  const [items, setItems] = useState<ResolvedNavItem[]>(() =>
    resolveNav({ order: [], hidden: [], labels: {} }, []),
  );
  const load = useCallback(() => {
    apiFetch<{ items: ResolvedNavItem[] }>("/api/v1/admin/navigation")
      .then((r) => setItems(r.items))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    load();
    window.addEventListener(NAV_CHANGED, load);
    return () => window.removeEventListener(NAV_CHANGED, load);
  }, [load]);
  return items;
}

function NavLink({
  href,
  label,
  Icon,
  pathname,
}: {
  href: string;
  label: string;
  Icon: typeof Home;
  pathname: string;
}) {
  const active =
    pathname === href || (href !== "/quote-to-cash" && pathname.startsWith(`${href}/`));
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex items-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-sm transition-colors",
        active
          ? "bg-muted font-semibold text-foreground"
          : "text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      <Icon aria-hidden className="size-4" />
      {label}
    </Link>
  );
}

export function QtcShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [epoch, setEpoch] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const settings = useSettings();
  const { access, can, reload } = useAccess();
  const phone = usePhone();
  const navItems = useNavItems().filter((i) => {
    const need = navPermission(i.key);
    return !i.hidden && (!need || can(need));
  });
  const panelInsets = usePanelInsets();
  const insets = settings.apiPanel ? panelInsets : undefined;

  /** Refetches what is on screen: remounts the page content (every view loads its own data) and the access state. */
  function refresh() {
    setRefreshing(true);
    setEpoch((n) => n + 1);
    router.refresh();
    void reload();
    window.setTimeout(() => setRefreshing(false), 600);
  }

  // Another device changed something: refetch quietly and say so.
  useWorkspaceSync(() => {
    setEpoch((n) => n + 1);
    router.refresh();
    void reload();
    useToasts.getState().push({ message: "Updated from another device." });
  });

  // A full screen tall, so the site footer starts below the fold and lists loading in do not push it.
  return (
    <div className="flex min-h-screen flex-1 flex-col md:flex-row" style={insets}>
      <aside className="border-b border-border print:hidden md:sticky md:top-0 md:max-h-screen md:w-56 md:shrink-0 md:self-start md:overflow-y-auto md:border-b-0 md:border-r">
        <div className="flex items-center justify-between gap-2 px-4 py-3 md:block">
          <Link href="/" className="flex items-center gap-2 text-sm font-semibold">
            <Home aria-hidden className="size-4" />
            All sample apps
          </Link>
        </div>
        <nav aria-label="Quote-to-Cash" className="px-2 pb-3 md:pb-6">
          <ul className="flex gap-1 relative overflow-x-auto md:flex-col">
            {navItems.map((item) => (
              <li key={item.key}>
                <NavLink
                  href={item.href}
                  label={item.label}
                  Icon={ICONS[item.icon]}
                  pathname={pathname}
                />
              </li>
            ))}
            {can("setup:manage") ? (
              <li className="md:mt-3 md:border-t md:border-border md:pt-3">
                <NavLink
                  href="/quote-to-cash/admin"
                  label="Admin"
                  Icon={ShieldCheck}
                  pathname={pathname}
                />
              </li>
            ) : null}
          </ul>
        </nav>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="glass sticky top-0 z-30 flex print:hidden flex-wrap items-center justify-end gap-3 border-b border-border px-4 py-2 sm:px-6">
          {phone ? null : <RunAs access={access} />}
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
          <Button
            variant="outline"
            size="sm"
            onClick={refresh}
            disabled={refreshing}
            data-testid="refresh-records"
          >
            <RefreshCw aria-hidden className={cn("size-4", refreshing && "animate-spin")} />
            <span className="max-sm:sr-only">Refresh</span>
          </Button>
        </div>
        <div className="print:hidden">
          {/* The phone row is laid out by CSS from the first paint and filled once the access state loads,
              so nothing below it moves (usePhone is false until hydration). */}
          <div className="flex min-h-11 justify-end border-b border-border px-4 py-1.5 sm:hidden">
            {phone ? <RunAs access={access} /> : null}
          </div>
          <RunAsBanner access={access} />
          <WorkspaceStrip />
          <JourneyBar />
        </div>
        <main id="main" className="min-w-0 flex-1 px-6 py-8 pb-24 print:p-0">
          <Fragment key={epoch}>{children}</Fragment>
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
