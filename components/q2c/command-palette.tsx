"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useState, useSyncExternalStore } from "react";
import { Search } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { apiFetch } from "@/lib/api/client";
import type { SearchKind, SearchResult } from "@/lib/search";
import { cn } from "@/lib/utils";

const PAGES: SearchResult[] = [
  {
    kind: "account",
    id: "p-obligations",
    label: "Obligations",
    detail: "Page",
    href: "/quote-to-cash/obligations",
  },
  { kind: "account", id: "p-tasks", label: "Tasks", detail: "Page", href: "/quote-to-cash/tasks" },
  {
    kind: "account",
    id: "p-account",
    label: "Accounts",
    detail: "Page",
    href: "/quote-to-cash/accounts",
  },
  {
    kind: "account",
    id: "p-catalog",
    label: "Catalog",
    detail: "Page",
    href: "/quote-to-cash/catalog",
  },
  {
    kind: "account",
    id: "p-orders",
    label: "Orders",
    detail: "Page",
    href: "/quote-to-cash/orders",
  },
  {
    kind: "account",
    id: "p-contracts",
    label: "Contracts",
    detail: "Page",
    href: "/quote-to-cash/contracts",
  },
  {
    kind: "account",
    id: "p-assets",
    label: "Assets",
    detail: "Page",
    href: "/quote-to-cash/assets",
  },
  {
    kind: "account",
    id: "p-amendments",
    label: "Amendments",
    detail: "Page",
    href: "/quote-to-cash/amendments",
  },
  {
    kind: "account",
    id: "p-bin",
    label: "Recycle bin",
    detail: "Page",
    href: "/quote-to-cash/bin",
  },
  {
    kind: "account",
    id: "p-settings",
    label: "Settings",
    detail: "Page",
    href: "/quote-to-cash/settings",
  },
];

const KIND: Record<SearchKind, string> = {
  account: "Account",
  order: "Order",
  contract: "Contract",
  asset: "Asset",
  amendment: "Amendment",
  task: "Task",
  obligation: "Obligation",
  product: "Product",
};

const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform);
const subscribe = () => () => undefined;

/** Search everything from anywhere in Quote-to-Cash: Ctrl or Cmd+K, type, arrows, Enter. */
export function CommandPalette() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [records, setRecords] = useState<SearchResult[]>([]);
  const [active, setActive] = useState(0);
  const [failed, setFailed] = useState(false);
  const listId = useId();
  const mac = useSyncExternalStore(subscribe, isMac, () => false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    const ctrl = new AbortController();
    const t = setTimeout(
      () => {
        apiFetch<{ data: SearchResult[] }>(
          `/api/v1/search${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`,
          {
            signal: ctrl.signal,
          },
        )
          .then((r) => {
            setRecords(r.data);
            setFailed(false);
            setActive(0);
          })
          .catch(() => !ctrl.signal.aborted && setFailed(true));
      },
      q ? 150 : 0,
    );
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [open, q]);

  const items = useMemo(() => {
    const w = q.trim().toLowerCase();
    const pages = w ? PAGES.filter((p) => p.label.toLowerCase().includes(w)) : [];
    return [...pages, ...records];
  }, [q, records]);

  function close() {
    setOpen(false);
    setQ("");
  }
  function go(r: SearchResult | undefined) {
    if (!r) return;
    close();
    router.push(r.href);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-keyshortcuts="Control+K Meta+K"
        className="inline-flex h-8 items-center gap-2 rounded-full border border-border bg-card px-3 text-sm hover:bg-muted"
      >
        <Search aria-hidden className="size-4" />
        <span className="max-sm:sr-only">Search</span>
        <kbd className="hidden rounded border border-border px-1.5 text-xs text-muted-foreground sm:inline">
          {mac ? "⌘K" : "Ctrl K"}
        </kbd>
      </button>
      <Dialog
        open={open}
        onClose={close}
        title="Search"
        className="mt-[12vh]"
        panelClassName="gap-3"
      >
        <div className="relative">
          <Search
            aria-hidden
            className="pointer-events-none absolute left-3 top-3 size-4 text-muted-foreground"
          />
          <input
            role="combobox"
            aria-expanded={items.length > 0}
            aria-controls={listId}
            aria-activedescendant={items[active] ? `${listId}-${active}` : undefined}
            aria-autocomplete="list"
            aria-label="Search records, products and pages"
            placeholder="Search records, products and pages"
            value={q}
            maxLength={80}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((a) => Math.min(a + 1, items.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => Math.max(a - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                go(items[active]);
              }
            }}
            className="h-10 w-full rounded-lg border border-border bg-card pl-9 pr-3 text-sm"
          />
        </div>
        <p className="text-xs text-muted-foreground">{q.trim() ? "Results" : "Recent records"}</p>
        {failed ? (
          <p role="alert" className="text-sm text-danger">
            Search is unavailable right now.
          </p>
        ) : null}
        <ul
          id={listId}
          role="listbox"
          aria-label="Results"
          className="-mx-1 max-h-[50vh] overflow-auto"
        >
          {items.map((r, i) => (
            <li
              key={`${r.kind}:${r.id}`}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseMove={() => setActive(i)}
              onClick={() => go(r)}
              className={cn(
                "flex cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm",
                i === active && "bg-muted",
              )}
            >
              <span className="min-w-0">
                <span className="block truncate font-medium">{r.label}</span>
                <span className="block truncate text-xs text-muted-foreground">{r.detail}</span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {r.detail === "Page" ? "Go to" : KIND[r.kind]}
              </span>
            </li>
          ))}
        </ul>
        {items.length === 0 && !failed ? (
          <p role="status" className="py-2 text-sm text-muted-foreground">
            {q.trim()
              ? `No matches for "${q.trim()}".`
              : "Nothing here yet. Create an order to get started."}
          </p>
        ) : null}
      </Dialog>
    </>
  );
}
