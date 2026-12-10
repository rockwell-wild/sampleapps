import { ApiError } from "@/lib/api/errors";
import { clientIp, readBodyLimited, tooMany } from "@/lib/api/endpoint";
import { jsonError, otherMethods } from "@/lib/api/routes";
import { parseViolations, reportFormat, summarize } from "@/lib/csp-report";
import { consume } from "@/lib/rate-limit";
import { BODY_LIMITS } from "@/lib/rate-limit/policies";

/**
 * Receives Content-Security-Policy violation reports from browsers (review finding P3-4; the policies
 * name this path in lib/csp.ts) and writes one log line per distinct violation. No session: browsers
 * send reports without cookies, and proxy.ts mints none for this path. Rate limited per IP, body capped,
 * strictly validated, and nothing but the directive, the blocked source reduced to a keyword or origin,
 * the page path and the disposition is logged. Nothing is stored.
 */

export const { GET, HEAD, PUT, PATCH, DELETE, OPTIONS } = otherMethods(["POST"]);

export async function POST(req: Request): Promise<Response> {
  try {
    const limit = await consume("cspReportIp", clientIp(req));
    if (!limit.ok) throw tooMany("cspReportIp", limit);

    const format = reportFormat(req.headers.get("content-type"));
    if (!format)
      throw new ApiError(
        415,
        "unsupported_media_type",
        "Send application/reports+json or application/csp-report",
      );

    const text = await readBodyLimited(req, BODY_LIMITS.cspReport);
    const violations = text ? parseViolations(format, text) : null;
    if (!violations) throw new ApiError(400, "invalid_report", "Not a violation report");

    const { entries, dropped } = summarize(violations);
    for (const v of entries) console.warn("[csp] violation", v);
    if (dropped) console.warn("[csp] more violations in the same batch", { count: dropped });
    return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof ApiError) return jsonError(req, e.status, e.code, e.message, e.headers);
    // The limiter's store is down or not configured: fail closed, and say nothing about why.
    console.error("[csp] report refused", { error: e instanceof Error ? e.name : "unknown" });
    return jsonError(req, 503, "unavailable", "Reports are not accepted right now");
  }
}
