import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CHAT } from "@/lib/chat/config";

/** `.env.example` documents variable names only; its comments must match the code's defaults (P2-22). */
const text = readFileSync(path.join(process.cwd(), ".env.example"), "utf8");
const lines = text.split("\n").filter((l) => l.trim() && !l.trim().startsWith("#"));
const fmt = (n: number) => n.toLocaleString("en-US");

describe(".env.example", () => {
  it("names variables without values", () => {
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) expect(l).toMatch(/^[A-Z][A-Z0-9_]*=$/);
  });

  it("states the chat budgets the code uses", () => {
    expect(text).toContain(`Default: ${CHAT.defaultDailyBudget}`);
    expect(text).toContain(`capped at ${fmt(CHAT.ipDailyTokens)}`);
    expect(text).toContain(`Default: ${CHAT.defaultModel}.`);
  });

  it("every variable it names is in the architecture table", () => {
    const docs = readFileSync(path.join(process.cwd(), "docs/architecture.md"), "utf8");
    for (const l of lines) expect(docs, l).toContain(`\`${l.slice(0, -1)}\``);
  });
});
