import { describe, expect, it } from "vitest";
import { EMPTY_ANSWER_TEXT, summarizeTurn } from "@/lib/chat/turn-summary";

const ok = (title?: string, status?: string) => ({
  ok: true,
  status: 200,
  ...(title ? { card: { kind: "order" as const, title, ...(status ? { status } : {}) } } : {}),
});
const fail = (code: string, message: string) => ({
  ok: false,
  status: 409,
  error: { code, message },
});
const pending = (summary: string) => ({
  ok: true,
  status: 202,
  pending: { actionId: "act_x", kind: "sign" as const, summary, facts: [], expiresAt: "" },
});

describe("summarizeTurn", () => {
  it("no tools and no text: the plain fallback", () => {
    expect(summarizeTurn([], { limitHit: false })).toBe(EMPTY_ANSWER_TEXT);
  });

  it("reads only: says it looked things up, and names the limit when one stopped it", () => {
    const reads = [{ name: "get_order", output: ok("ORD-0004") }];
    expect(summarizeTurn(reads, { limitHit: false })).toMatch(/^I looked things up but ran out/);
    expect(summarizeTurn(reads, { limitHit: true })).toMatch(/reached the limit for one message/);
  });

  it("lists done, waiting and refused in that order, reads last, and never calls a pending action done", () => {
    const text = summarizeTurn(
      [
        { name: "get_order", output: ok("ORD-0004") },
        { name: "adjust_order_pricing", output: pending("Apply a 35% discount on ORD-0004") },
        { name: "generate_contract", output: fail("pending_confirmation", "model-facing text") },
        { name: "add_line_to_order", output: ok("ORD-0004", "Draft") },
      ],
      { limitHit: false },
    );
    expect(text.split("\n")).toEqual([
      "Here is where this message got to:",
      "- Done: Add line to order: ORD-0004 (Draft).",
      "- Waiting for your confirmation: Apply a 35% discount on ORD-0004. Use Confirm or Cancel on the card above.",
      "- Generate contract: not done, because a confirmation is waiting for you first.",
      "- Looked up: Get order: ORD-0004.",
      "",
      "Nothing that is waiting for you has happened yet.",
    ]);
    // Text written for the model (the lock message) never reaches the visitor.
    expect(text).not.toContain("model-facing");
  });

  it("explains a refused profile, an unexpected failure and a thrown tool in plain words", () => {
    const text = summarizeTurn(
      [
        { name: "change_owner", output: fail("forbidden", "x") },
        { name: "run_report", output: fail("tool_error", "x") },
        { name: "create_task", errorText: "boom" },
      ],
      { limitHit: false },
    );
    expect(text).toContain(
      "Change owner: not done, because your current profile (Run as) is not allowed to do this.",
    );
    expect(text).toContain("Run report: not done, because it failed unexpectedly.");
    expect(text).toContain("Create task: not done, because it failed unexpectedly.");
    expect(text).not.toContain("boom");
  });

  it("uses the handler's own message for other refusals, one short sentence", () => {
    const long = `Only an approved contract can be signed. ${"x".repeat(300)}`;
    const text = summarizeTurn([{ name: "sign_contract", output: fail("not_approved", long) }], {
      limitHit: false,
    });
    const line = text.split("\n")[1]!;
    expect(line.startsWith("- Sign contract: not done, because Only an approved contract")).toBe(
      true,
    );
    expect(line.length).toBeLessThan(230);
  });

  it("repeated identical results are listed once, and the limit line closes the message", () => {
    const text = summarizeTurn(
      [
        { name: "search_catalog", output: fail("tool_limit", "x") },
        { name: "search_catalog", output: fail("tool_limit", "x") },
      ],
      { limitHit: true },
    );
    expect(text.match(/Search catalog/g)).toHaveLength(1);
    expect(
      text.endsWith(
        "I reached the limit for one message before writing an answer. Ask me to continue.",
      ),
    ).toBe(true);
  });
});
