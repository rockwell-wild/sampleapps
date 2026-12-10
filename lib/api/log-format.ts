import { SESSION_COOKIE } from "@/lib/session/sign";
import type { ApiLogEvent, ApiSource } from "./types";

/* ------------------------------ JSON highlighting ----------------------------- */

export type JsonTokenType = "key" | "string" | "number" | "boolean" | "null" | "text";
export interface JsonToken {
  type: JsonTokenType;
  text: string;
}

const TOKEN =
  /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*")(\s*:)?|\b(true|false)\b|\bnull\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

/** Pretty-prints a value and splits it into tokens for syntax highlighting. Pure. */
export function tokenizeJson(value: unknown): JsonToken[] {
  const text = value === undefined ? "undefined" : JSON.stringify(value, null, 2);
  const out: JsonToken[] = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ type: "text", text: text.slice(last, at) });
    if (m[1] !== undefined) {
      if (m[2] !== undefined) {
        out.push({ type: "key", text: m[1] });
        out.push({ type: "text", text: m[2] });
      } else out.push({ type: "string", text: m[1] });
    } else if (m[3] !== undefined) out.push({ type: "boolean", text: m[0] });
    else if (m[0] === "null") out.push({ type: "null", text: m[0] });
    else out.push({ type: "number", text: m[0] });
    last = at + m[0].length;
  }
  if (last < text.length) out.push({ type: "text", text: text.slice(last) });
  return out;
}

/* ------------------------------------ cURL ------------------------------------ */

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/**
 * Builds a runnable cURL command for a logged call. The session cookie is httpOnly and never
 * readable by script, so it is a placeholder the user fills in from their own browser.
 */
export function buildCurl(
  e: Pick<ApiLogEvent, "method" | "path" | "request" | "source">,
  origin: string,
): string {
  const parts = ["curl"];
  if (e.method !== "GET") parts.push("-X", e.method);
  parts.push(shq(`${origin}${e.path}`));
  parts.push("-H", shq("accept: application/json"));
  parts.push("-H", shq(`x-api-source: ${e.source}`));
  parts.push("-H", shq(`cookie: ${SESSION_COOKIE}=<your session cookie>`));
  const hasBody = e.request !== null && e.request !== undefined && e.method !== "GET";
  if (hasBody) {
    parts.push("-H", shq("content-type: application/json"));
    parts.push("--data-raw", shq(JSON.stringify(e.request)));
  }
  return parts.join(" ");
}

/* ----------------------------------- filters ---------------------------------- */

export type StatusFilter = "all" | "2xx" | "4xx" | "5xx" | "network";
export interface LogFilters {
  source: "all" | ApiSource;
  status: StatusFilter;
  query: string;
}
export const DEFAULT_FILTERS: LogFilters = { source: "all", status: "all", query: "" };

const statusClass = (s: number): StatusFilter | "other" =>
  s === 0
    ? "network"
    : s >= 200 && s < 300
      ? "2xx"
      : s >= 400 && s < 500
        ? "4xx"
        : s >= 500
          ? "5xx"
          : "other";

/** Newest first. */
export function applyFilters(events: readonly ApiLogEvent[], f: LogFilters): ApiLogEvent[] {
  const q = f.query.trim().toLowerCase();
  return events
    .filter(
      (e) =>
        (f.source === "all" || e.source === f.source) &&
        (f.status === "all" || statusClass(e.status) === f.status) &&
        (!q || `${e.method} ${e.path}`.toLowerCase().includes(q)),
    )
    .slice()
    .reverse();
}

/* ---------------------------------- truncation -------------------------------- */

export const MAX_BODY_BYTES = 64 * 1024;

/** Keeps the log light: very large bodies are replaced by a small marker with a preview. */
export function clipBody(value: unknown, max = MAX_BODY_BYTES): unknown {
  if (value === null || value === undefined) return value ?? null;
  let text: string;
  try {
    text = JSON.stringify(value);
  } catch {
    return "[unserializable]";
  }
  if (text.length <= max) return value;
  return { _truncated: true, bytes: text.length, preview: `${text.slice(0, 2000)}…` };
}

export const statusLabel = (status: number): string =>
  status === 0
    ? "Network error"
    : status >= 500
      ? "Server error"
      : status >= 400
        ? "Client error"
        : status >= 300
          ? "Redirect"
          : "OK";
