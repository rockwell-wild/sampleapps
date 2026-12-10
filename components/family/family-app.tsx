"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ChevronsDownUp, ChevronsUpDown, History, Minus, Plus, UserPlus } from "lucide-react";
import { AboutDrawer } from "@/components/about/about-drawer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataMenu } from "@/components/family/data-menu";
import { ChangeToast, HistoryButtons, useHistoryKeys } from "@/components/family/history-controls";
import { PersonPanel } from "@/components/family/person-panel";
import { PrivacyBanner } from "@/components/family/privacy-banner";
import {
  ChecksPanel,
  PeopleList,
  RelationshipBuilder,
  RelationshipFinder,
} from "@/components/family/side-panels";
import { SourcesPanel } from "@/components/family/sources-panel";
import { collapseAllIds, collapseBeyond, generationsBelow } from "@/lib/family/expand";
import { TreeCanvas } from "@/components/family/tree-canvas";
import { buildGraph } from "@/lib/family/graph";
import { EMPTY_LAYOUT, layoutTree, type ViewMode } from "@/lib/family/layout";
import { searchPeople } from "@/lib/family/search";
import { useFamily } from "@/lib/family/store";
import { useViewTree } from "@/lib/family/use-view-tree";
import { displayName } from "@/lib/family/types";
import { auditSources } from "@/lib/family/audit";
import { validateTree } from "@/lib/family/validate";
import { cn } from "@/lib/utils";

const MODES: Array<{ id: ViewMode; label: string; hint: string }> = [
  {
    id: "family",
    label: "Whole family",
    hint: "Ancestors, descendants, partners and siblings around the centered person",
  },
  { id: "ancestors", label: "Ancestors", hint: "Only the centered person and their ancestors" },
  {
    id: "descendants",
    label: "Descendants",
    hint: "Only the centered person and their descendants",
  },
];

// The timeline is only fetched when it is opened.
const TimelineView = dynamic(
  () => import("@/components/family/timeline-view").then((m) => m.TimelineView),
  {
    ssr: false,
    loading: () => (
      <p role="status" className="text-sm text-muted-foreground">
        Loading timeline…
      </p>
    ),
  },
);

type Tab = "person" | "people" | "relationship" | "builder" | "sources" | "checks";

const PHONE = "(max-width: 639px)";
/** True on phone-width screens, where secondary tools fold behind one button. Server and first paint assume false. */
function usePhone(): boolean {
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

export function FamilyApp() {
  const status = useFamily((s) => s.status);
  const tree = useFamily((s) => s.tree);
  const focusId = useFamily((s) => s.focusId);
  const selectedId = useFamily((s) => s.selectedId);
  const mode = useFamily((s) => s.mode);
  const collapsed = useFamily((s) => s.collapsed);
  const notice = useFamily((s) => s.notice);
  const [tab, setTab] = useState<Tab>("person");
  const [showTimeline, setShowTimeline] = useState(false);
  const phone = usePhone();
  const [moreTools, setMoreTools] = useState(false);
  const showTools = !phone || moreTools;
  // The print copy is an image of the static SVG, never parsed as HTML: a name in an imported file can
  // only ever be text in it (review finding P3-3).
  const [printUrl, setPrintUrl] = useState<string | null>(null);
  const startPrint = (svg: string) =>
    setPrintUrl(URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" })));

  useEffect(() => {
    void useFamily.getState().init();
  }, []);
  useHistoryKeys();

  const viewTree = useViewTree();
  const graph = useMemo(() => buildGraph(tree), [tree]);
  const layout = useMemo(() => {
    if (!focusId || !tree.people[focusId]) return EMPTY_LAYOUT;
    try {
      return layoutTree(tree, { rootId: focusId, mode, collapsed: new Set(collapsed) }, graph);
    } catch {
      return EMPTY_LAYOUT;
    }
  }, [tree, focusId, mode, collapsed, graph]);
  const warnings = useMemo(() => [...validateTree(tree), ...auditSources(tree)], [tree]);

  // Selecting someone opens their details (adjusting state during render, not in an effect).
  const [seenSelected, setSeenSelected] = useState(selectedId);
  if (selectedId !== seenSelected) {
    setSeenSelected(selectedId);
    if (selectedId) setTab("person");
  }

  // Printing: the print-only image opens the dialog once it has loaded; afterwards it goes away and its
  // object URL is released.
  useEffect(() => {
    if (!printUrl) return;
    const done = () => setPrintUrl(null);
    window.addEventListener("afterprint", done, { once: true });
    return () => {
      window.removeEventListener("afterprint", done);
      URL.revokeObjectURL(printUrl);
    };
  }, [printUrl]);

  const fitKey = `${focusId}|${mode}|${collapsed.join(",")}|${status}`;
  const focusName = focusId && tree.people[focusId] ? displayName(tree.people[focusId]!) : null;
  const peopleCount = Object.keys(tree.people).length;

  return (
    <>
      <main
        id="main"
        className="mx-auto flex w-full max-w-[96rem] flex-1 flex-col gap-4 px-4 py-6 print:hidden"
      >
        <div className="flex min-h-16 flex-wrap items-end justify-between gap-3">
          <div>
            <nav aria-label="Breadcrumb" className="text-sm">
              <Link className="text-link underline underline-offset-4" href="/">
                All sample apps
              </Link>
            </nav>
            <h1 className="text-2xl font-bold">Family Tree Builder</h1>
          </div>
          <AboutDrawer app="family" />
          {tree.sample ? (
            <Badge data-testid="sample-badge" className="text-sm">
              Sample data: a fictional family. Any resemblance to real people is coincidental.
            </Badge>
          ) : null}
        </div>

        <PrivacyBanner />

        <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" onClick={() => useFamily.getState().addPersonAndSelect()}>
              <UserPlus className="size-4" aria-hidden="true" /> Add person
            </Button>
            <HistoryButtons />
            <div
              role="group"
              aria-label="Tree view"
              className="flex overflow-hidden rounded-md border border-border"
            >
              {MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  title={m.hint}
                  aria-pressed={mode === m.id}
                  onClick={() => useFamily.getState().setMode(m.id)}
                  className={cn(
                    "h-10 px-3 text-sm",
                    mode === m.id ? "bg-primary text-primary-foreground" : "bg-card hover:bg-muted",
                  )}
                >
                  {m.label}
                </button>
              ))}
            </div>
            {showTools ? (
              <BranchControls graph={graph} focusId={focusId} disabled={mode === "ancestors"} />
            ) : null}
            <Button
              type="button"
              variant="outline"
              aria-expanded={showTimeline}
              aria-controls="timeline-region"
              onClick={() => setShowTimeline((v) => !v)}
            >
              <History className="size-4" aria-hidden="true" /> Timeline
            </Button>
            <SearchBox />
            {phone ? (
              <Button
                type="button"
                variant="outline"
                aria-expanded={moreTools}
                aria-controls="family-more-tools"
                onClick={() => setMoreTools((v) => !v)}
              >
                {moreTools ? "Fewer tools" : "More tools"}
              </Button>
            ) : null}
          </div>
          <div id="family-more-tools">
            {showTools ? (
              <DataMenu onPrint={startPrint} onReviewChecks={() => setTab("checks")} />
            ) : null}
          </div>
        </div>

        <div role="status" aria-live="polite" className="min-h-6 text-sm">
          {notice ? (
            <span
              className={notice.kind === "error" ? "text-[var(--danger)]" : "text-muted-foreground"}
              data-testid="notice"
            >
              {notice.text}
            </span>
          ) : null}
        </div>

        <div className="grid min-h-[34rem] grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_26rem]">
          <section aria-label="Tree" className="flex min-h-[28rem] min-w-0 flex-col gap-2">
            <p
              className="min-h-[3.25rem] text-sm text-muted-foreground sm:min-h-10"
              data-testid="tree-summary"
            >
              {status === "loading"
                ? "Loading your saved tree..."
                : focusName
                  ? `Centered on ${focusName}. Showing ${layout.nodes.length} of ${peopleCount} people.`
                  : `${peopleCount} people.`}{" "}
              Drag to pan, scroll or use the buttons to zoom. Arrow keys move between people, Enter
              opens details, F centers the tree, C collapses descendants.
            </p>
            {layout.engine === "fallback" &&
            layout.nodes.length > 1 &&
            (layout.ignoredLinks.length || layout.ignoredPartners.length) ? (
              <p role="note" className="text-sm text-[var(--warning)]">
                Some links form a loop or an unusual structure, so a simplified layout is used. See
                the Checks tab.
              </p>
            ) : null}
            <div className="min-h-0 flex-1">
              <TreeCanvas
                data={viewTree}
                graph={graph}
                layout={layout}
                focusId={focusId}
                selectedId={selectedId}
                collapsed={collapsed}
                canCollapse={mode !== "ancestors"}
                fitKey={fitKey}
                onSelect={(id) => useFamily.getState().select(id)}
                onToggleCollapse={(id) => useFamily.getState().toggleCollapsed(id)}
                onFocusPerson={(id) => useFamily.getState().setFocus(id)}
              />
            </div>
          </section>

          <aside
            aria-label="Details"
            className="flex flex-col gap-3 rounded-lg border border-border p-3"
          >
            <Tabs
              value={tab}
              onChange={setTab}
              tabs={[
                { id: "person", label: "Person" },
                { id: "people", label: "People" },
                { id: "relationship", label: "Relationship" },
                { id: "builder", label: "Builder" },
                { id: "sources", label: "Sources" },
                { id: "checks", label: warnings.length ? `Checks (${warnings.length})` : "Checks" },
              ]}
            />
            <div
              role="tabpanel"
              id={`panel-${tab}`}
              aria-labelledby={`tab-${tab}`}
              tabIndex={-1}
              className="min-w-0"
            >
              {tab === "person" ? (
                selectedId ? (
                  <PersonPanel personId={selectedId} />
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Select a person in the tree or the People tab to see and edit their details.
                  </p>
                )
              ) : null}
              {tab === "people" ? <PeopleList /> : null}
              {tab === "relationship" ? <RelationshipFinder /> : null}
              {tab === "builder" ? <RelationshipBuilder /> : null}
              {tab === "sources" ? <SourcesPanel /> : null}
              {tab === "checks" ? <ChecksPanel /> : null}
            </div>
          </aside>
        </div>
        <div id="timeline-region">{showTimeline ? <TimelineView /> : null}</div>
      </main>
      {/* Print-only copy of the current view: the static, light themed SVG as an image. */}
      {printUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- a local object URL, nothing to optimize
        <img
          id="print-sheet"
          src={printUrl}
          alt={focusName ? `Family tree centered on ${focusName}` : "Family tree"}
          className="hidden h-auto w-full print:block"
          onLoad={() => window.print()}
        />
      ) : null}
      <ChangeToast />
    </>
  );
}

/** Expand or collapse the tree: all at once, or by number of generations below the centered person. */
function BranchControls({
  graph,
  focusId,
  disabled,
}: {
  graph: ReturnType<typeof buildGraph>;
  focusId: string | null;
  disabled: boolean;
}) {
  const collapsed = useFamily((s) => s.collapsed);
  const max = focusId ? generationsBelow(graph, focusId) : 0;
  // Generations currently shown below the centered person, derived from what is collapsed.
  const shown = (() => {
    if (!focusId || !collapsed.length) return max;
    for (let n = 0; n <= max; n++) {
      const want = new Set(collapseBeyond(graph, focusId, n));
      if (want.size === collapsed.length && collapsed.every((c) => want.has(c))) return n;
    }
    return null;
  })();
  const set = (n: number) => {
    if (!focusId) return;
    const clamped = Math.max(0, Math.min(max, n));
    useFamily
      .getState()
      .setCollapsed(clamped >= max ? [] : collapseBeyond(graph, focusId, clamped));
  };
  const off = disabled || !focusId || max === 0;
  return (
    <div
      role="group"
      aria-label="Expand and collapse branches"
      className="flex flex-wrap items-center gap-2"
      data-testid="branch-controls"
    >
      <Button
        type="button"
        variant="outline"
        disabled={off}
        onClick={() => useFamily.getState().setCollapsed([])}
      >
        <ChevronsUpDown className="size-4" aria-hidden="true" /> Expand all
      </Button>
      <Button
        type="button"
        variant="outline"
        disabled={off}
        onClick={() => useFamily.getState().setCollapsed(collapseAllIds(graph))}
      >
        <ChevronsDownUp className="size-4" aria-hidden="true" /> Collapse all
      </Button>
      <div className="flex items-center gap-1 rounded-md border border-border px-1">
        <button
          type="button"
          aria-label="Show one generation fewer"
          disabled={off || shown === 0}
          onClick={() => set((shown ?? max) - 1)}
          className="grid size-8 place-items-center rounded hover:bg-muted disabled:opacity-40"
        >
          <Minus className="size-4" aria-hidden="true" />
        </button>
        <span
          className="min-w-28 text-center text-sm"
          data-testid="generation-count"
          aria-live="polite"
        >
          {off ? "Generations" : shown === null ? "Custom" : `${shown} of ${max} below`}
        </span>
        <button
          type="button"
          aria-label="Show one generation more"
          disabled={off || shown === max}
          onClick={() => set((shown ?? 0) + 1)}
          className="grid size-8 place-items-center rounded hover:bg-muted disabled:opacity-40"
        >
          <Plus className="size-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

function Tabs<T extends string>({
  value,
  onChange,
  tabs,
}: {
  value: T;
  onChange: (t: T) => void;
  tabs: Array<{ id: T; label: string }>;
}) {
  const refs = useRef(new Map<T, HTMLButtonElement>());
  const onKey = (e: React.KeyboardEvent) => {
    const i = tabs.findIndex((t) => t.id === value);
    const j =
      e.key === "ArrowRight"
        ? (i + 1) % tabs.length
        : e.key === "ArrowLeft"
          ? (i - 1 + tabs.length) % tabs.length
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? tabs.length - 1
              : -1;
    if (j < 0) return;
    e.preventDefault();
    onChange(tabs[j]!.id);
    refs.current.get(tabs[j]!.id)?.focus();
  };
  return (
    <div
      role="tablist"
      aria-label="Details sections"
      className="flex flex-wrap gap-1 border-b border-border pb-2"
      onKeyDown={onKey}
    >
      {tabs.map((t) => (
        <button
          key={t.id}
          ref={(el) => void (el ? refs.current.set(t.id, el) : refs.current.delete(t.id))}
          role="tab"
          id={`tab-${t.id}`}
          type="button"
          aria-selected={value === t.id}
          aria-controls={`panel-${t.id}`}
          tabIndex={value === t.id ? 0 : -1}
          onClick={() => onChange(t.id)}
          className={cn(
            "rounded-md px-3 py-1.5 text-sm",
            value === t.id ? "bg-primary text-primary-foreground" : "hover:bg-muted",
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

function SearchBox() {
  const tree = useViewTree();
  const setFocus = useFamily((s) => s.setFocus);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const results = useMemo(
    () => (q.trim() ? searchPeople(tree.people, q, 8) : []),
    [tree.people, q],
  );
  const pick = (id: string) => {
    setFocus(id);
    setQ("");
    setOpen(false);
  };
  return (
    <div className="relative min-w-56 flex-1" role="search">
      <label htmlFor="tree-search" className="sr-only">
        Search the tree
      </label>
      <input
        id="tree-search"
        type="search"
        value={q}
        placeholder="Search by name, place or note"
        autoComplete="off"
        role="combobox"
        aria-expanded={open && results.length > 0}
        aria-controls="tree-search-results"
        aria-autocomplete="list"
        aria-activedescendant={
          open && results[active] ? `search-opt-${results[active]!.id}` : undefined
        }
        onChange={(e) => {
          setQ(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && results[active]) {
            e.preventDefault();
            pick(results[active]!.id);
          } else if (e.key === "ArrowDown" && results.length) {
            e.preventDefault();
            setOpen(true);
            setActive((a) => (a + 1) % results.length);
          } else if (e.key === "ArrowUp" && results.length) {
            e.preventDefault();
            setActive((a) => (a - 1 + results.length) % results.length);
          } else if (e.key === "Escape") setOpen(false);
        }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        className="h-10 w-full rounded-md border border-border bg-card px-3 text-sm text-foreground placeholder:text-muted-foreground"
      />
      {open && q.trim() ? (
        <ul
          id="tree-search-results"
          role="listbox"
          aria-label="Search results"
          className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-md border border-border bg-card p-1 shadow-lg"
        >
          {results.length ? (
            results.map((p, i) => (
              <li
                key={p.id}
                id={`search-opt-${p.id}`}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(p.id)}
                className={cn(
                  "cursor-pointer rounded px-2 py-1.5 text-sm hover:bg-muted",
                  i === active && "bg-muted",
                )}
              >
                {displayName(p)}
              </li>
            ))
          ) : (
            <li
              role="option"
              aria-selected={false}
              aria-disabled="true"
              className="px-2 py-1.5 text-sm text-muted-foreground"
            >
              No matches
            </li>
          )}
        </ul>
      ) : null}
    </div>
  );
}
