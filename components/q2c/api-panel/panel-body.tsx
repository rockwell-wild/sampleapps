"use client";

import { useMemo, useState, type ReactNode } from "react";
import { FileJson, Trash2 } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/field";
import { applyFilters, type StatusFilter } from "@/lib/api/log-format";
import { useApiLog } from "@/lib/api/log-store";
import { EventRow } from "./event-row";
import { usePanel } from "./panel-store";

/** Toolbar + filterable call list. Shared by the docked panel, the pop-out window and the floating (PiP) window. */
export function PanelBody({ controls, empty }: { controls?: ReactNode; empty?: string }) {
  const events = useApiLog((s) => s.events);
  const clear = useApiLog((s) => s.clear);
  const filters = usePanel((s) => s.filters);
  const setFilters = usePanel((s) => s.setFilters);
  const [toast, setToast] = useState("");
  const shown = useMemo(() => applyFilters(events, filters), [events, filters]);
  const filtered = filters.source !== "all" || filters.status !== "all" || filters.query !== "";

  function copied(what: string) {
    setToast(what);
    setTimeout(() => setToast(""), 2500);
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-card text-foreground">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <h2 className="mr-2 text-sm font-semibold">
          API calls{" "}
          <span className="font-normal text-muted-foreground" data-testid="api-count">
            ({shown.length}
            {filtered ? ` of ${events.length}` : ""})
          </span>
        </h2>
        <label className="sr-only" htmlFor="api-filter-source">
          Source
        </label>
        <Select
          id="api-filter-source"
          className="h-8 w-auto text-xs"
          value={filters.source}
          onChange={(e) => setFilters({ source: e.target.value as typeof filters.source })}
        >
          <option value="all">All sources</option>
          <option value="ui">UI</option>
          <option value="chatbot">Chatbot</option>
        </Select>
        <label className="sr-only" htmlFor="api-filter-status">
          Status
        </label>
        <Select
          id="api-filter-status"
          className="h-8 w-auto text-xs"
          value={filters.status}
          onChange={(e) => setFilters({ status: e.target.value as StatusFilter })}
        >
          <option value="all">All statuses</option>
          <option value="2xx">2xx success</option>
          <option value="4xx">4xx client error</option>
          <option value="5xx">5xx server error</option>
          <option value="network">Network error</option>
        </Select>
        <label className="sr-only" htmlFor="api-filter-query">
          Filter by method or path
        </label>
        <Input
          id="api-filter-query"
          type="search"
          placeholder="Filter path"
          className="h-8 w-36 text-xs"
          value={filters.query}
          maxLength={80}
          onChange={(e) => setFilters({ query: e.target.value })}
        />
        <Button variant="outline" size="sm" onClick={clear} disabled={events.length === 0}>
          <Trash2 aria-hidden className="size-3.5" /> Clear
        </Button>
        {/* The OpenAPI 3.1 description of every endpoint, generated from their schemas. */}
        <a
          href="/openapi.json"
          target="_blank"
          rel="noopener"
          className={buttonVariants({ variant: "outline", size: "sm" })}
          data-testid="api-openapi"
        >
          <FileJson aria-hidden className="size-3.5" /> OpenAPI
          <span className="sr-only"> description (opens in a new tab)</span>
        </a>
        <span className="ml-auto flex flex-wrap items-center gap-1">{controls}</span>
      </div>
      <p
        role="status"
        aria-live="polite"
        className="px-3 text-xs text-muted-foreground empty:hidden"
        data-testid="api-toast"
      >
        {toast}
      </p>
      <ul
        className="min-h-0 flex-1 overflow-auto"
        aria-label="API calls, newest first"
        data-testid="api-list"
      >
        {shown.map((e) => (
          <EventRow key={`${e.id}|${e.at}`} event={e} onCopied={copied} />
        ))}
        {shown.length === 0 ? (
          <li className="px-3 py-6 text-sm text-muted-foreground">
            {events.length === 0
              ? (empty ?? "No calls yet. Use the app and every API call appears here.")
              : "No calls match the filters."}
          </li>
        ) : null}
      </ul>
    </div>
  );
}
