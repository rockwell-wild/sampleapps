import { describe, expect, it } from "vitest";
import { explainChatError } from "@/lib/chat/explain";

const body = (error: object) => new Error(JSON.stringify({ error }));

describe("explainChatError", () => {
  it("session message cap is explicit and blocking", () => {
    const r = explainChatError(
      body({ code: "rate_limited", details: { policy: "chatSessionDay" } }),
    );
    expect(r.message).toContain("all 30 assistant messages");
    expect(r).toMatchObject({ blocking: true, retryable: false });
  });
  it("per-IP limits: hourly is retryable, daily is not", () => {
    expect(
      explainChatError(body({ code: "rate_limited", details: { policy: "chatIpHour" } })),
    ).toMatchObject({ retryable: true, blocking: false });
    expect(
      explainChatError(body({ code: "rate_limited", details: { policy: "chatIpDay" } })),
    ).toMatchObject({ retryable: false, blocking: true });
  });
  it("budget exhaustion passes the server's wording and blocks", () => {
    const r = explainChatError(
      body({
        code: "budget_exhausted",
        message: "The assistant has reached its daily budget. It resets at midnight UTC.",
      }),
    );
    expect(r.message).toContain("midnight UTC");
    expect(r.blocking).toBe(true);
  });
  it("disabled, not configured, bot and session errors", () => {
    expect(explainChatError(body({ code: "chat_disabled" })).blocking).toBe(true);
    expect(explainChatError(body({ code: "not_configured" })).blocking).toBe(true);
    expect(explainChatError(body({ code: "bot_detected" })).message).toContain("Automated traffic");
    expect(explainChatError(body({ code: "no_session" })).message).toContain("Reload");
  });
  it("validation messages pass through", () => {
    expect(
      explainChatError(body({ code: "validation_failed", message: "At most 2000 characters" }))
        .message,
    ).toBe("At most 2000 characters");
  });
  it("short plain text (stream errors) is shown; anything else is generic and never echoes raw JSON", () => {
    expect(
      explainChatError(new Error("The assistant is busy right now. Please try again in a moment."))
        .message,
    ).toContain("busy");
    const r = explainChatError(new Error('{"weird":"shape","secret":"x"}'));
    expect(r.message).toBe("Something went wrong with the assistant. Please try again.");
    expect(explainChatError(undefined).message).toContain("Something went wrong");
    expect(explainChatError("x".repeat(500)).message).toContain("Something went wrong");
  });
});
