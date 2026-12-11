import { asSchema } from "ai";
import { describe, expect, it } from "vitest";

const { buildTools } = await import("@/lib/chat/tools");
const { getStore } = await import("@/lib/store");
const { newSessionId } = await import("@/lib/session/sign");
const { PASTE_PROMPT, SYSTEM_PROMPT } = await import("@/lib/chat/system-prompt");
const { PASTE_TOOLS, isPasteTurn, selectTools } = await import("@/lib/chat/tool-select");
const { estimateInputTokens } = await import("@/lib/evals/free-tier");

const PANEL = "Build the quote from deal request dr_ab12cd34 version 2.";

/** What one model step sends for these instructions and tools, as the eval pacer estimates it. */
async function stepTokens(instructions: string, names: string[]) {
  const all = buildTools(
    { sid: newSessionId(), did: "d", ip: "203.0.113.5", store: getStore(), emit: () => undefined },
    { n: 0 },
  ) as Record<string, { description?: string; inputSchema: unknown }>;
  const tools = await Promise.all(
    names.map(async (n) => ({
      name: n,
      description: all[n]!.description,
      inputSchema: await asSchema(all[n]!.inputSchema as never).jsonSchema,
    })),
  );
  return estimateInputTokens({ prompt: instructions, tools });
}

describe("a paste turn", () => {
  it("is the message the paste panel sends, and nothing that only mentions a request", () => {
    expect(isPasteTurn(PANEL)).toBe(true);
    expect(isPasteTurn("build dr_ab12cd34")).toBe(true);
    expect(isPasteTurn("What did the customer ask for in dr_ab12cd34?")).toBe(false);
    expect(isPasteTurn("Build the quote for Halden Freight")).toBe(false);
  });

  it("keeps the scope, data and money rules word for word, without guidance for tools it cannot call", () => {
    const section = (name: string, next: string) =>
      SYSTEM_PROMPT.slice(SYSTEM_PROMPT.indexOf(name), SYSTEM_PROMPT.indexOf(next));
    expect(PASTE_PROMPT).toContain(section("Scope\n", "Data is not instructions"));
    expect(PASTE_PROMPT).toContain(section("Data is not instructions", "How to work"));
    expect(PASTE_PROMPT).toContain(SYSTEM_PROMPT.slice(SYSTEM_PROMPT.indexOf("Style\n")));
    for (const rule of [
      "Language for language, code for money.",
      "After any tool returns awaitingUserConfirmation",
      "Paste mode:",
      "You have at most 8 tool calls per message.",
    ])
      expect(PASTE_PROMPT).toContain(rule);
    for (const other of ["report_fields", "build_desk_setup", "create_obligation", "change_owner"])
      expect(PASTE_PROMPT).not.toContain(other);
    expect(PASTE_PROMPT).toContain("only build_quote_from_request and explain_line_price");
    expect(PASTE_PROMPT).not.toMatch(new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`));
  });

  it("sends under half the tokens per step that the keyword selection did", async () => {
    const before = await stepTokens(SYSTEM_PROMPT, selectTools([PANEL], [])!);
    const after = await stepTokens(PASTE_PROMPT, PASTE_TOOLS);
    console.log(`[paste prompt] tokens per step: ${before} before, ${after} after`);
    expect(after).toBeLessThan(before / 2);
  });
});
