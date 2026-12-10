import { z } from "zod";

/**
 * Content-Security-Policy violation reports (review finding P3-4). Browsers send them in two shapes:
 * - the Reporting API (`report-to`): `application/reports+json`, an array of reports, each with a
 *   camelCase `body`;
 * - the older `report-uri`: `application/csp-report` (some browsers say `application/json`), one
 *   object under `csp-report` with kebab-case keys.
 * Both are validated strictly (the fields the specifications define, nothing else), then reduced to
 * what an operator needs to find the policy gap: the directive, where the blocked content came from (a
 * keyword or an origin, never a full URL), the page path (no query) and whether the policy was enforced.
 * Script samples, source files, referrers, the policy text and user agents are never kept or logged.
 */

const url = z.string().max(2048);
const num = z.number().int().min(0).max(1e9);

/** Reporting API body (CSP Level 3, `CSPViolationReportBody`). */
const reportBody = z.strictObject({
  documentURL: url,
  referrer: url.nullish(),
  blockedURL: url.nullish(),
  effectiveDirective: z.string().max(64),
  originalPolicy: z.string().max(8192).nullish(),
  sourceFile: url.nullish(),
  sample: z.string().max(512).nullish(),
  disposition: z.enum(["enforce", "report"]),
  statusCode: num.nullish(),
  lineNumber: num.nullish(),
  columnNumber: num.nullish(),
});

const reportingApi = z
  .array(
    z.strictObject({
      type: z.literal("csp-violation"),
      age: num.optional(),
      url,
      user_agent: z.string().max(1024).optional(),
      body: reportBody,
    }),
  )
  .min(1)
  .max(50);

/** `report-uri` body (CSP Level 2). */
const legacy = z.strictObject({
  "csp-report": z.strictObject({
    "document-uri": url,
    referrer: url.optional(),
    "violated-directive": z.string().max(1024).optional(),
    "effective-directive": z.string().max(64).optional(),
    "original-policy": z.string().max(8192).optional(),
    disposition: z.enum(["enforce", "report"]).optional(),
    "blocked-uri": url.optional(),
    "line-number": num.optional(),
    "column-number": num.optional(),
    "source-file": url.optional(),
    "status-code": num.optional(),
    "script-sample": z.string().max(512).optional(),
  }),
});

export interface Violation {
  directive: string;
  blocked: string;
  page: string;
  disposition: "enforce" | "report";
}

export type ReportFormat = "reporting-api" | "report-uri";

/** Which shape a content type announces, or null for anything a browser would not send. */
export function reportFormat(contentType: string | null): ReportFormat | null {
  const type = (contentType ?? "").split(";")[0]!.trim().toLowerCase();
  if (type === "application/reports+json") return "reporting-api";
  if (type === "application/csp-report" || type === "application/json") return "report-uri";
  return null;
}

const KEYWORDS = new Set([
  "inline",
  "eval",
  "wasm-eval",
  "trusted-types-policy",
  "trusted-types-sink",
]);

/** A keyword, a scheme (`data`, `blob`) or an origin. Never a path or query, which can carry data. */
export function blockedSource(raw: string | null | undefined): string {
  const v = (raw ?? "").trim();
  if (!v) return "inline";
  if (KEYWORDS.has(v)) return v;
  try {
    const u = new URL(v);
    if (u.protocol === "http:" || u.protocol === "https:") return u.origin;
    return u.protocol.slice(0, -1);
  } catch {
    // Older browsers send a bare scheme ("data", "blob") or a keyword they spell their own way.
    return /^[a-z][a-z0-9+.-]{0,31}$/i.test(v) ? v.toLowerCase() : "other";
  }
}

/** The path of the page, without its query or fragment. */
export function pagePath(raw: string): string {
  try {
    return new URL(raw).pathname.slice(0, 200);
  } catch {
    return "unknown";
  }
}

/** The directive name only: `report-uri` reports may carry the whole directive with its sources. */
const directiveName = (raw: string | undefined) => {
  const name = (raw ?? "").trim().split(/\s+/)[0]!.toLowerCase();
  return /^[a-z-]{1,40}$/.test(name) ? name : "unknown";
};

/** Parses a report request body. Returns null for anything that is not a well-formed report. */
export function parseViolations(format: ReportFormat, text: string): Violation[] | null {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  if (format === "reporting-api") {
    const r = reportingApi.safeParse(json);
    if (!r.success) return null;
    return r.data.map(({ body }) => ({
      directive: directiveName(body.effectiveDirective),
      blocked: blockedSource(body.blockedURL),
      page: pagePath(body.documentURL),
      disposition: body.disposition,
    }));
  }
  const r = legacy.safeParse(json);
  if (!r.success) return null;
  const b = r.data["csp-report"];
  return [
    {
      directive: directiveName(b["effective-directive"] ?? b["violated-directive"]),
      blocked: blockedSource(b["blocked-uri"]),
      page: pagePath(b["document-uri"]),
      disposition: b.disposition ?? "enforce",
    },
  ];
}

/** At most this many distinct violations are logged per request; the rest are counted. */
export const MAX_LOGGED = 10;

/** Identical violations in one batch become one entry with a count. */
export function summarize(violations: Violation[]): {
  entries: (Violation & { count: number })[];
  dropped: number;
} {
  const byKey = new Map<string, Violation & { count: number }>();
  for (const v of violations) {
    const key = `${v.directive}|${v.blocked}|${v.page}|${v.disposition}`;
    const seen = byKey.get(key);
    if (seen) seen.count++;
    else byKey.set(key, { ...v, count: 1 });
  }
  const all = [...byKey.values()];
  return {
    entries: all.slice(0, MAX_LOGGED),
    dropped: all.slice(MAX_LOGGED).reduce((n, e) => n + e.count, 0),
  };
}
