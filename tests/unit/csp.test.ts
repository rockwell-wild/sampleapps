import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { apiCsp, appCsp, familyTreeCsp, staticCsp, themeScriptSource } from "@/lib/csp";
import { THEME_BOOTSTRAP } from "@/lib/q2c/theme-bootstrap";

const directive = (policy: string, name: string) =>
  policy
    .split("; ")
    .find((d) => d.startsWith(`${name} `))
    ?.slice(name.length + 1);

describe("content security policies", () => {
  it("the app policy has no 'unsafe-inline' for scripts: a nonce and the theme script hash only", async () => {
    const policy = appCsp("bm9uY2U=", await themeScriptSource());
    const scripts = directive(policy, "script-src")!;
    expect(scripts).toContain("'nonce-bm9uY2U='");
    expect(scripts).not.toContain("'unsafe-inline'");
    expect(scripts).not.toContain("strict-dynamic");
  });

  it("the theme hash is the sha256 of the exact inline script the root layout renders", async () => {
    const expected = `'sha256-${createHash("sha256").update(THEME_BOOTSTRAP).digest("base64")}'`;
    expect(await themeScriptSource()).toBe(expected);
  });

  it.each([
    ["app", () => appCsp("n", "'sha256-x'")],
    ["static", () => staticCsp],
    ["family tree", () => familyTreeCsp],
  ])("%s policy: own origin only, no plugins, no framing, no foreign forms", (_n, get) => {
    const p = get();
    expect(directive(p, "default-src")).toBe("'self'");
    expect(directive(p, "object-src")).toBe("'none'");
    expect(directive(p, "frame-ancestors")).toBe("'none'");
    expect(directive(p, "form-action")).toBe("'self'");
    expect(directive(p, "base-uri")).toBe("'self'");
    expect(directive(p, "connect-src")).not.toMatch(/https?:/);
  });

  it("static pages keep 'unsafe-inline' for scripts (their inline scripts are not known to the server)", () => {
    expect(directive(staticCsp, "script-src")).toContain("'unsafe-inline'");
  });

  it("API responses may load nothing", () => {
    expect(apiCsp).toBe("default-src 'none'; frame-ancestors 'none'");
  });
});
