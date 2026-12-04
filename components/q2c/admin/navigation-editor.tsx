"use client";

import { useCallback, useEffect, useState } from "react";
import { Eye, EyeOff, RotateCcw } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { notifyNavChanged } from "@/components/q2c/admin/admin-nav-bus";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { SortableList } from "@/components/ui/sortable-list";
import { apiFetch } from "@/lib/api/client";
import {
  MAX_NAV_LABEL,
  PROTECTED_KEYS,
  type NavConfig,
  type ResolvedNavItem,
} from "@/lib/nav/items";
import { useToasts } from "@/lib/q2c/toasts";

interface NavResponse {
  config: NavConfig;
  items: ResolvedNavItem[];
  customized: boolean;
}

/** Rearranges the sidebar: drag to reorder, hide items, rename them. Saved per session. */
export function NavigationEditor() {
  const push = useToasts((t) => t.push);
  const [items, setItems] = useState<ResolvedNavItem[] | null>(null);
  const [saved, setSaved] = useState<string>("");
  const [customized, setCustomized] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sig = (list: ResolvedNavItem[]) =>
    JSON.stringify(list.map((i) => [i.key, i.hidden, i.label]));

  const load = useCallback(
    () =>
      apiFetch<NavResponse>("/api/v1/admin/navigation")
        .then((r) => {
          setItems(r.items);
          setSaved(sig(r.items));
          setCustomized(r.customized);
        })
        .catch((e: unknown) =>
          setError(e instanceof Error ? e.message : "Could not load the navigation"),
        ),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const dirty = items ? sig(items) !== saved : false;

  const patch = (key: string, change: Partial<ResolvedNavItem>) =>
    setItems((cur) => cur?.map((i) => (i.key === key ? { ...i, ...change } : i)) ?? cur);

  async function save() {
    if (!items) return;
    setBusy(true);
    setError(null);
    try {
      const r = await apiFetch<NavResponse>("/api/v1/admin/navigation", {
        method: "PUT",
        body: {
          order: items.map((i) => i.key),
          hidden: items.filter((i) => i.hidden).map((i) => i.key),
          labels: Object.fromEntries(
            items
              .filter((i) => i.label.trim() && i.label !== i.defaultLabel)
              .map((i) => [i.key, i.label.trim()]),
          ),
        },
      });
      setItems(r.items);
      setSaved(sig(r.items));
      setCustomized(r.customized);
      notifyNavChanged();
      push({ message: "Navigation saved" });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    setBusy(true);
    try {
      const r = await apiFetch<NavResponse>("/api/v1/admin/navigation", { method: "DELETE" });
      setItems(r.items);
      setSaved(sig(r.items));
      setCustomized(false);
      notifyNavChanged();
      push({ message: "Navigation reset to the default" });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not reset");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Breadcrumbs
        items={[
          { label: "Quote-to-Cash" },
          { label: "Admin", href: "/quote-to-cash/admin" },
          { label: "Navigation" },
        ]}
      />
      <h1 className="text-2xl font-semibold tracking-tight">Navigation</h1>
      <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
        Arrange the left sidebar for everyone who uses this org. Drag a row by its grip, or use the
        arrows. Hide items you do not use and rename the ones you call something else. Custom
        objects appear here as soon as they are created.
      </p>

      {error ? (
        <p role="alert" className="mt-4 text-sm text-danger">
          {error}
        </p>
      ) : null}

      {items ? (
        <div className="mt-6 grid max-w-2xl gap-4">
          <SortableList
            label="Navigation items"
            testId="nav-editor"
            items={items}
            getKey={(i) => i.key}
            getLabel={(i) => i.label}
            onReorder={setItems}
          >
            {(i) => (
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  aria-label={`Label for ${i.defaultLabel}`}
                  value={i.label}
                  maxLength={MAX_NAV_LABEL}
                  onChange={(e) => patch(i.key, { label: e.target.value })}
                  className={`h-9 max-w-56 ${i.hidden ? "text-muted-foreground line-through" : ""}`}
                />
                {i.custom ? (
                  <span className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">
                    Custom object
                  </span>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-pressed={i.hidden}
                  disabled={PROTECTED_KEYS.includes(i.key)}
                  title={
                    PROTECTED_KEYS.includes(i.key) ? "Settings always stays visible" : undefined
                  }
                  onClick={() => patch(i.key, { hidden: !i.hidden })}
                >
                  {i.hidden ? (
                    <>
                      <EyeOff aria-hidden className="size-4" /> Hidden
                    </>
                  ) : (
                    <>
                      <Eye aria-hidden className="size-4" /> Shown
                    </>
                  )}
                </Button>
              </div>
            )}
          </SortableList>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => void save()} disabled={!dirty || busy} data-testid="nav-save">
              Save navigation
            </Button>
            <Button variant="outline" onClick={() => void reset()} disabled={!customized || busy}>
              <RotateCcw aria-hidden className="size-4" /> Reset to default
            </Button>
            {dirty ? <span className="text-xs text-muted-foreground">Unsaved changes</span> : null}
          </div>
        </div>
      ) : (
        <p role="status" className="mt-6 text-muted-foreground">
          Loading…
        </p>
      )}
    </>
  );
}
