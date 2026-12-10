"use client";

import { useId, useState } from "react";
import { ChevronRight, Copy } from "lucide-react";
import { buildCurl, statusLabel } from "@/lib/api/log-format";
import type { ApiLogEvent } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { copyText } from "./copy";
import { JsonView } from "./json-view";

const time = (at: number) => new Date(at).toLocaleTimeString("en-US", { hour12: false });

function StatusBadge({ status }: { status: number }) {
  const bad = status === 0 || status >= 400;
  return (
    <span
      className={cn(
        "rounded border px-1.5 py-0.5 text-xs font-semibold tabular-nums",
        bad ? "border-danger text-danger" : "border-success text-success",
      )}
      title={statusLabel(status)}
    >
      {status === 0 ? "ERR" : status}
      <span className="sr-only"> {statusLabel(status)}</span>
    </span>
  );
}

export function EventRow({
  event,
  onCopied,
  compact = false,
}: {
  event: ApiLogEvent;
  onCopied: (what: string) => void;
  /** Inside a run trace: every call is the chatbot's, and on a phone the clock column is hidden too. */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const doCopy = async (text: string, what: string) => {
    const ok = await copyText(text);
    onCopied(ok ? `Copied ${what}` : `Could not copy ${what}`);
  };
  return (
    <li
      className="border-b border-border"
      data-testid="api-event"
      data-status={event.status}
      data-source={event.source}
      data-method={event.method}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-muted"
      >
        <ChevronRight
          aria-hidden
          className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")}
        />
        <span
          className={cn(
            "w-16 shrink-0 tabular-nums text-muted-foreground",
            compact && "max-sm:hidden",
          )}
        >
          {time(event.at)}
        </span>
        <span className="w-14 shrink-0 font-mono font-semibold">{event.method}</span>
        <span className="min-w-0 flex-1 truncate font-mono" title={event.path}>
          {event.path}
        </span>
        <StatusBadge status={event.status} />
        <span className="w-16 shrink-0 text-right tabular-nums text-muted-foreground">
          {event.latencyMs} ms
        </span>
        {compact ? null : (
          <span className="w-16 shrink-0 rounded border border-border px-1.5 py-0.5 text-center">
            {event.source === "chatbot" ? "Chatbot" : "UI"}
          </span>
        )}
      </button>
      {open ? (
        <div
          id={panelId}
          role="region"
          aria-label={`Details for ${event.method} ${event.path}`}
          className="grid gap-3 px-3 pb-3 text-xs [&>*]:min-w-0"
          data-testid="api-event-detail"
        >
          <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">Request ID</dt>
              <dd className="break-all font-mono" data-testid="api-request-id">
                {event.id}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Source</dt>
              <dd>{event.source === "chatbot" ? "Chatbot tool call" : "UI"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Total</dt>
              <dd>{event.latencyMs} ms</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Server handler</dt>
              <dd data-testid="api-server-ms">
                {event.serverMs === undefined ? "not reported" : `${event.serverMs} ms`}
              </dd>
            </div>
          </dl>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1 hover:bg-muted"
              onClick={() => void doCopy(buildCurl(event, window.location.origin), "cURL command")}
            >
              <Copy aria-hidden className="size-3.5" /> Copy as cURL
            </button>
            <button
              type="button"
              className="rounded-md border border-border px-2.5 py-1 hover:bg-muted"
              onClick={() => void doCopy(JSON.stringify(event.response, null, 2), "response")}
            >
              Copy response
            </button>
            {event.request !== null ? (
              <button
                type="button"
                className="rounded-md border border-border px-2.5 py-1 hover:bg-muted"
                onClick={() => void doCopy(JSON.stringify(event.request, null, 2), "request")}
              >
                Copy request
              </button>
            ) : null}
          </div>
          {event.request !== null ? (
            <section aria-label="Request body">
              <h3 className="mb-1 font-semibold">Request</h3>
              <JsonView value={event.request} label="Request JSON" />
            </section>
          ) : null}
          <section aria-label="Response body">
            <h3 className="mb-1 font-semibold">Response</h3>
            <JsonView value={event.response} label="Response JSON" />
          </section>
        </div>
      ) : null}
    </li>
  );
}
