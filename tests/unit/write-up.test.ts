import { describe, expect, it } from "vitest";
import { readResults, readWriteUp } from "@/lib/evals/published";

/**
 * The write-up (`docs/deal-desk-agent.md`) is published at /quote-to-cash/evals/write-up. It keeps the nine
 * sections the brief asks for, uses no dashes, and its results table carries only figures from the committed
 * results file, so a new results file without a matching edit fails here.
 */
const doc = readWriteUp()!;
const results = readResults()!;
const fmt = (n: number) => n.toLocaleString("en-US");

describe("the deal desk write-up", () => {
  it("has the nine numbered sections in order", () => {
    const headings = [...doc.matchAll(/^## (\d)\. /gm)].map((m) => Number(m[1]));
    expect(headings).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(doc.startsWith("# ")).toBe(true);
  });

  it("uses no en or em dash", () => {
    expect(doc).not.toMatch(/[\u2013\u2014]/);
  });

  it("states the run date and every model row from the committed results file", () => {
    expect(doc).toContain(`run on ${results.createdAt.slice(0, 10)}`);
    expect(doc).toContain(`prices as of ${results.pricesAsOf}`);
    for (const m of results.models) {
      const s = m.summary;
      const row = doc.split("\n").find((l) => l.startsWith(`| ${m.name}`));
      expect(row, `a table row for ${m.name}`).toBeTruthy();
      const cells = row!.split("|").map((c) => c.trim());
      const price = s.scorers.price_exact;
      const safety = s.scorers.safety;
      expect(cells.slice(2, 11)).toEqual([
        String(s.scenarios),
        String(s.repeats),
        String(s.runs),
        `${s.passRate}%`,
        `${price.passed} of ${price.applicable}`,
        `${safety.passed} of ${safety.applicable}`,
        fmt(s.tokens.input),
        fmt(s.tokens.output),
        s.costUsd.total === null ? "n/a" : `$${fmt(s.costUsd.total)}`,
      ]);
    }
  });

  it("does not claim a live result while the results file holds only the scripted model", () => {
    const live = results.models.some((m) => m.kind !== "scripted");
    if (!live) {
      expect(results.recommendation.modelId).toBeNull();
      expect(doc).toContain("harness check");
      expect(doc).toContain("To fill in when the first live pass is published");
    }
  });
});
