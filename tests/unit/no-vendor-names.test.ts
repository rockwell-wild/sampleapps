import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The site says it is not affiliated with any employer or vendor, so product, vendor and employer names
 * stay out of everything it ships and documents: say "CRM" and "ERP" instead.
 */
const ROOT = path.resolve(__dirname, "../..");
const NAMES =
  /\b(salesforce|netsuite|hubspot|zuora|docusign|quickbooks|oracle|servicenow|pipedrive|zoho|sap)\b/i;
const TEXT = /\.(tsx?|mjs|md|json|css|txt|ya?ml)$/;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === "node_modules" ? [] : files(full);
    return TEXT.test(name) ? [full] : [];
  });
}

describe("no vendor names", () => {
  const scanned = [
    path.join(ROOT, "README.md"),
    path.join(ROOT, "proxy.ts"),
    ...["app", "components", "lib", "docs", "scripts"].flatMap((d) => files(path.join(ROOT, d))),
    // Scenarios and held-out notes; run output is generated and never scanned.
    ...files(path.join(ROOT, "evals")).filter((f) => !f.includes(`${path.sep}results${path.sep}`)),
  ];

  it("scans the app, the library code and the docs", () => {
    expect(scanned.length).toBeGreaterThan(200);
  });

  it("names no vendor in code, copy, API keys or docs", () => {
    const hits = scanned.flatMap((f) =>
      readFileSync(f, "utf8")
        .split("\n")
        .flatMap((line, i) =>
          NAMES.test(line)
            ? [`${path.relative(ROOT, f)}:${i + 1}: ${line.trim().slice(0, 80)}`]
            : [],
        ),
    );
    expect(hits).toEqual([]);
  });
});
