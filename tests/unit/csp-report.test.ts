import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_LOGGED,
  blockedSource,
  pagePath,
  parseViolations,
  reportFormat,
  summarize,
} from "@/lib/csp-report";
import { CSP_REPORT_PATH, REPORTING_ENDPOINTS, appCsp, familyTreeCsp, staticCsp } from "@/lib/csp";

const { POST, GET } = await import("@/app/api/csp-report/route");
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");

/** A report as Chromium sends it through the Reporting API. */
const chromium = (over: Record<string, unknown> = {}) => ({
  type: "csp-violation",
  age: 12,
  url: "https://app.example/quote-to-cash/orders?q=secret",
  user_agent: "Mozilla/5.0",
  body: {
    documentURL: "https://app.example/quote-to-cash/orders?q=secret",
    referrer: "https://app.example/",
    blockedURL: "inline",
    effectiveDirective: "script-src-elem",
    originalPolicy: "default-src 'self'; script-src 'self' 'nonce-abc'",
    sourceFile: "https://app.example/quote-to-cash/orders?q=secret",
    sample: "alert(document.cookie)",
    disposition: "enforce",
    statusCode: 200,
    lineNumber: 3,
    columnNumber: 9,
    ...over,
  },
});

/** A report as a browser without the Reporting API sends it to `report-uri`. */
const legacy = (over: Record<string, unknown> = {}) => ({
  "csp-report": {
    "document-uri": "https://app.example/tour?ref=mail",
    referrer: "",
    "violated-directive": "img-src 'self' data: blob:",
    "effective-directive": "img-src",
    "original-policy": "default-src 'self'",
    disposition: "report",
    "blocked-uri": "https://tracker.example/pixel.gif?id=123",
    "line-number": 1,
    "column-number": 2,
    "source-file": "https://app.example/tour",
    "status-code": 200,
    "script-sample": "",
    ...over,
  },
});

describe("parsing violation reports", () => {
  it("knows the two content types browsers send, and nothing else", () => {
    expect(reportFormat("application/reports+json")).toBe("reporting-api");
    expect(reportFormat("application/csp-report; charset=utf-8")).toBe("report-uri");
    expect(reportFormat("application/json")).toBe("report-uri");
    expect(reportFormat("text/plain")).toBeNull();
    expect(reportFormat(null)).toBeNull();
  });

  it("keeps the directive, the blocked source, the page path and the disposition only", () => {
    const v = parseViolations("reporting-api", JSON.stringify([chromium()]));
    expect(v).toEqual([
      {
        directive: "script-src-elem",
        blocked: "inline",
        page: "/quote-to-cash/orders",
        disposition: "enforce",
      },
    ]);
    const text = JSON.stringify(v);
    for (const leak of ["secret", "alert", "nonce", "Mozilla", "cookie"])
      expect(text).not.toContain(leak);
  });

  it("reads report-uri reports, reducing a blocked URL to its origin", () => {
    expect(parseViolations("report-uri", JSON.stringify(legacy()))).toEqual([
      {
        directive: "img-src",
        blocked: "https://tracker.example",
        page: "/tour",
        disposition: "report",
      },
    ]);
    // Older browsers name only the violated directive, with its sources.
    const old = legacy({ "effective-directive": undefined });
    expect(parseViolations("report-uri", JSON.stringify(old))![0]!.directive).toBe("img-src");
  });

  it("refuses unknown keys, the wrong report type, malformed JSON and empty batches", () => {
    expect(parseViolations("reporting-api", JSON.stringify([chromium({ extra: 1 })]))).toBeNull();
    expect(
      parseViolations("reporting-api", JSON.stringify([{ ...chromium(), type: "deprecation" }])),
    ).toBeNull();
    expect(parseViolations("report-uri", JSON.stringify(legacy({ "x-extra": "1" })))).toBeNull();
    expect(parseViolations("reporting-api", "{not json")).toBeNull();
    expect(parseViolations("reporting-api", "[]")).toBeNull();
    expect(parseViolations("reporting-api", JSON.stringify(legacy()))).toBeNull();
  });

  it("reduces blocked sources to a keyword, a scheme or an origin", () => {
    expect(blockedSource("")).toBe("inline");
    expect(blockedSource("eval")).toBe("eval");
    expect(blockedSource("data")).toBe("data");
    expect(blockedSource("data:image/svg+xml,<svg>secret</svg>")).toBe("data");
    expect(blockedSource("blob:https://app.example/1234")).toBe("blob");
    expect(blockedSource("https://cdn.example/a/b.js?token=1")).toBe("https://cdn.example");
    expect(blockedSource("self something")).toBe("other");
    expect(pagePath("https://app.example/a/b?c=d#e")).toBe("/a/b");
    expect(pagePath("not a url")).toBe("unknown");
  });

  it("logs identical violations in a batch once, with a count, and caps distinct ones", () => {
    const same = Array.from({ length: 5 }, () => chromium());
    const s = summarize(parseViolations("reporting-api", JSON.stringify(same))!);
    expect(s.entries).toHaveLength(1);
    expect(s.entries[0]!.count).toBe(5);

    const many = Array.from({ length: MAX_LOGGED + 3 }, (_, i) =>
      chromium({ blockedURL: `https://host${i}.example/x.js` }),
    );
    const m = summarize(parseViolations("reporting-api", JSON.stringify(many))!);
    expect(m.entries).toHaveLength(MAX_LOGGED);
    expect(m.dropped).toBe(3);
  });
});

describe("the policies name the endpoint", () => {
  it("app and static pages report to it; the Family Tree reports nothing", () => {
    for (const p of [appCsp("n", "'sha256-x'"), staticCsp]) {
      expect(p).toContain(`report-uri ${CSP_REPORT_PATH}`);
      expect(p).toContain("report-to csp");
    }
    expect(familyTreeCsp).not.toMatch(/report-(uri|to)/);
    expect(REPORTING_ENDPOINTS).toBe(`csp="${CSP_REPORT_PATH}"`);
  });
});

describe("POST /api/csp-report", () => {
  let ip = 0;
  const post = (body: string, type = "application/reports+json", pinned?: string) =>
    POST(
      new Request(`http://localhost${CSP_REPORT_PATH}`, {
        method: "POST",
        headers: { "content-type": type, "x-forwarded-for": pinned ?? `192.0.2.${++ip}` },
        body,
      }),
    );
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    __resetMemoryLimiter();
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it("accepts a report with 204 and logs the reduced violation only", async () => {
    const res = await post(JSON.stringify([chromium(), chromium()]));
    expect(res.status).toBe(204);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("[csp] violation", {
      directive: "script-src-elem",
      blocked: "inline",
      page: "/quote-to-cash/orders",
      disposition: "enforce",
      count: 2,
    });
    const logged = JSON.stringify(warn.mock.calls);
    for (const leak of ["secret", "alert", "nonce", "Mozilla"]) expect(logged).not.toContain(leak);
  });

  it("accepts report-uri bodies", async () => {
    expect((await post(JSON.stringify(legacy()), "application/csp-report")).status).toBe(204);
  });

  it("refuses other content types (415), bad reports (400) and large bodies (413)", async () => {
    const bad = async (res: Response, status: number, code: string) => {
      expect(res.status).toBe(status);
      expect((await res.json()).error.code).toBe(code);
    };
    await bad(
      await post(JSON.stringify([chromium()]), "text/plain"),
      415,
      "unsupported_media_type",
    );
    await bad(await post(JSON.stringify([{ hello: 1 }])), 400, "invalid_report");
    await bad(await post(""), 400, "invalid_report");
    await bad(await post("x".repeat(40 * 1024)), 413, "payload_too_large");
    expect(warn).not.toHaveBeenCalled();
  });

  it("rate limits per IP", async () => {
    const body = JSON.stringify([chromium()]);
    for (let i = 0; i < 30; i++)
      expect((await post(body, undefined, "192.0.2.200")).status).toBe(204);
    const res = await post(body, undefined, "192.0.2.200");
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBeTruthy();
    expect((await post(body, undefined, "192.0.2.201")).status).toBe(204);
  });

  it("answers other methods with the API's JSON 405", async () => {
    const res = await GET!(new Request(`http://localhost${CSP_REPORT_PATH}`));
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("POST, OPTIONS");
  });
});

describe("no HTML sinks", () => {
  // Review finding P3-3: with 'unsafe-inline' scripts on the static pages, an HTML sink is one escaping
  // bug away from script execution. The only one left is the root layout's fixed, hashed theme script.
  const ROOT = path.resolve(__dirname, "../..");
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) return files(full);
      return /\.tsx?$/.test(name) ? [full] : [];
    });

  it("app, components and lib use no innerHTML, outerHTML, insertAdjacentHTML or document.write", () => {
    const found = ["app", "components", "lib"]
      .flatMap((d) => files(path.join(ROOT, d)))
      .flatMap((f) => {
        const src = readFileSync(f, "utf8");
        return /dangerouslySetInnerHTML|\.innerHTML|\.outerHTML|insertAdjacentHTML|document\.write/.test(
          src,
        )
          ? [path.relative(ROOT, f)]
          : [];
      });
    expect(found).toEqual(["app/layout.tsx"]);
  });
});
