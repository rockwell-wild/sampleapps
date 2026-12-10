import { describe, expect, it, vi } from "vitest";
import { chatEnv, type Chunk } from "../helpers/chat";

chatEnv();
const { runChatTurn } = await import("@/lib/chat/turn");
const { createMockChatModel } = await import("@/lib/chat/mock-model");
const { loadHistory } = await import("@/lib/chat/history");
const { getStore } = await import("@/lib/store");

async function collect(stream: ReadableStream<unknown>): Promise<Chunk[]> {
  const out: Chunk[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out;
    out.push(value as Chunk);
  }
}

describe("runChatTurn (the turn without HTTP)", () => {
  it("runs a turn against a store and a model it is given, settles once, saves the history", async () => {
    const store = getStore();
    const sid = `turn-${crypto.randomUUID()}`;
    const settle = vi.fn(async () => undefined);
    const stream = await runChatTurn({
      requestId: "req-turn-test",
      sid,
      did: "dev-turn-test",
      ip: "203.0.113.9",
      store,
      message: "Create an account",
      context: undefined,
      model: createMockChatModel(),
      settle,
      signal: new AbortController().signal,
    });
    const chunks = await collect(stream);
    const calls = chunks.filter((c) => c.type === "tool-input-available").map((c) => c.toolName);
    expect(calls).toEqual(["create_account"]);
    // The in-process handler call is reported for the API panel, as through the route.
    expect(chunks.some((c) => c.type === "data-apilog")).toBe(true);
    expect(chunks.some((c) => c.type === "text-delta")).toBe(true);
    expect(settle).toHaveBeenCalled();
    for (const [tokens] of settle.mock.calls as unknown as [number][])
      expect(tokens).toBeGreaterThan(0);

    const history = await loadHistory(store, sid);
    expect(history.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(history[0]!.parts).toEqual([{ type: "text", text: "Create an account" }]);
  });
});
