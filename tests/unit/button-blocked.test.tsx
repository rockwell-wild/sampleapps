import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Button } from "@/components/ui/button";

/** P2-13: an action the profile may not use explains itself to mouse, keyboard, touch and screen readers. */
describe("a blocked button", () => {
  const out = renderToStaticMarkup(
    <Button blockedReason="Read Only is not allowed to create accounts." disabled title="x">
      New account
    </Button>,
  );

  it("stays focusable and is announced as unavailable, with the reason as its description", () => {
    expect(out).toContain('aria-disabled="true"');
    expect(out).not.toContain(' disabled=""');
    expect(out).not.toContain('title="x"');
    const described = /aria-describedby="([^"]+)"/.exec(out)![1]!;
    expect(out).toContain(`id="${described}" role="tooltip"`);
    expect(out).toContain("Read Only is not allowed to create accounts.");
  });

  it("an available button renders as before", () => {
    const plain = renderToStaticMarkup(<Button disabled>Save</Button>);
    expect(plain).toMatch(/^<button[^>]* disabled=""/);
    expect(plain).not.toContain("tooltip");
  });
});

describe("no permission reason hides in a title", () => {
  it("components pass why()/whyNotEdit() as blockedReason, not as title", () => {
    const files: string[] = [];
    const walk = (d: string) => {
      for (const f of readdirSync(d)) {
        const p = path.join(d, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith(".tsx")) files.push(p);
      }
    };
    walk(path.join(process.cwd(), "components"));
    const offenders = files.filter((f) =>
      /title=\{(why|whyNotEdit)\(/.test(readFileSync(f, "utf8")),
    );
    expect(offenders).toEqual([]);
  });
});
