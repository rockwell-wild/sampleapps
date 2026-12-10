import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const dir = path.join(process.cwd(), "tests/e2e");
const specs = readdirSync(dir)
  .filter((f) => f.endsWith(".spec.ts"))
  .map((f) => ({ f, src: readFileSync(path.join(dir, f), "utf8") }));
const withAxe = specs.filter(({ src }) => src.includes("new AxeBuilder"));

describe("e2e accessibility checks", () => {
  it("every spec that runs axe uses the shared builder, which scrolls to the top first", () => {
    expect(withAxe.length).toBeGreaterThan(30);
    const direct = specs.filter(({ src }) => src.includes("@axe-core/playwright")).map((s) => s.f);
    expect(direct).toEqual([]);
    const other = withAxe
      .filter(({ src }) => !src.includes('import AxeBuilder from "./axe";'))
      .map((s) => s.f);
    expect(other).toEqual([]);
  });

  it("every axe run checks WCAG 2.2 AA", () => {
    const missing = withAxe.flatMap(({ f, src }) =>
      src
        .split("new AxeBuilder")
        .slice(1)
        .filter((call) => !call.slice(0, 400).includes('"wcag22aa"'))
        .map(() => f),
    );
    expect(missing).toEqual([]);
  });
});
