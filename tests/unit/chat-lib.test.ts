import { describe, expect, it, vi } from "vitest";
import { budgetState, reserve, utcDay } from "@/lib/chat/budget";
import {
  botIdEnforced,
  CHAT,
  chatEnabled,
  dailyBudget,
  mockModelEnabled,
  modelId,
} from "@/lib/chat/config";
import { trimHistory } from "@/lib/chat/history";
import { safeText } from "@/lib/chat/summarize";
import type { ChatUIMessage } from "@/lib/chat/types";
import { createMemoryStore } from "@/lib/store/memory";

const day = utcDay();

describe("token budget", () => {
  it("reserves, then settles to actual usage (idempotent)", async () => {
    const s = createMemoryStore();
    const r = await reserve(s, "1.1.1.1", 12_000);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(await s.get(`chat:tok:g:${day}`)).toBe("12000");
    await r.settle(500);
    await r.settle(99_999); // second settle is ignored
    expect(await s.get(`chat:tok:g:${day}`)).toBe("500");
    expect(await s.get(`chat:tok:ip:${day}:1.1.1.1`)).toBe("500");
  });

  it("settling above the reservation charges the overage (the cap is on real usage)", async () => {
    const s = createMemoryStore();
    const r = await reserve(s, "ip", 1_000);
    if (!r.ok) throw new Error("setup");
    await r.settle(1_800);
    expect(await s.get(`chat:tok:g:${day}`)).toBe("1800");
  });

  it("refuses when the global budget would be exceeded, and rolls the reservation back", async () => {
    vi.stubEnv("CHAT_DAILY_TOKEN_BUDGET", "20000");
    const s = createMemoryStore();
    expect((await reserve(s, "a", 12_000)).ok).toBe(true);
    const second = await reserve(s, "b", 12_000);
    expect(second).toEqual({ ok: false, reason: "global" });
    expect(await s.get(`chat:tok:g:${day}`)).toBe("12000"); // rolled back
    expect(await s.get(`chat:tok:ip:${day}:b`)).toBeNull();
    vi.unstubAllEnvs();
  });

  it("per-IP cap: one address cannot use more than its daily share, and the global reservation is released", async () => {
    const s = createMemoryStore();
    for (let i = 0; i < 5; i++) expect((await reserve(s, "same", 8_000)).ok).toBe(true); // 40,000
    const over = await reserve(s, "same", 8_000);
    expect(over).toEqual({ ok: false, reason: "ip" });
    expect(await s.get(`chat:tok:g:${day}`)).toBe("40000");
    expect((await reserve(s, "other", 8_000)).ok).toBe(true); // a different IP is unaffected
  });

  it("budgets are per UTC day", async () => {
    const s = createMemoryStore();
    const today = new Date("2026-12-02T23:59:00Z");
    const tomorrow = new Date("2026-12-03T00:01:00Z");
    expect(utcDay(today)).toBe("2026-12-02");
    expect(utcDay(tomorrow)).toBe("2026-12-03");
    await reserve(s, "ip", 12_000, today);
    expect(await s.get("chat:tok:g:2026-12-03")).toBeNull();
  });

  it("budgetState: ok, low from 80%, exhausted when another turn cannot be reserved", async () => {
    vi.stubEnv("CHAT_DAILY_TOKEN_BUDGET", "100000");
    const s = createMemoryStore();
    expect((await budgetState(s)).state).toBe("ok");
    await s.incrBy(`chat:tok:g:${day}`, 80_000, 100);
    expect((await budgetState(s)).state).toBe("low");
    await s.incrBy(`chat:tok:g:${day}`, 15_000, 100); // 95,000 + 8,000 reserve > 100,000
    expect((await budgetState(s)).state).toBe("exhausted");
    vi.unstubAllEnvs();
  });

  it("propagates store failures so callers fail closed", async () => {
    const broken = {
      ...createMemoryStore(),
      incrBy: async () => {
        throw new Error("redis down");
      },
    };
    await expect(reserve(broken as never, "ip")).rejects.toThrow("redis down");
  });
});

describe("history trimming", () => {
  const m = (role: "user" | "assistant", text: string): ChatUIMessage => ({
    id: crypto.randomUUID(),
    role,
    parts: [{ type: "text", text }],
  });
  it("keeps the newest messages and always starts with a user turn", () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      m(i % 2 === 0 ? "user" : "assistant", `m${i}`),
    );
    const out = trimHistory(many);
    expect(out.length).toBeLessThanOrEqual(CHAT.storedMessages);
    expect(out[0]!.role).toBe("user");
    expect((out.at(-1)!.parts[0] as { text: string }).text).toBe("m59");
  });
  it("drops oldest messages to stay under the byte cap", () => {
    const big = Array.from({ length: 10 }, (_, i) =>
      m(i % 2 === 0 ? "user" : "assistant", "x".repeat(60_000)),
    );
    const out = trimHistory(big);
    expect(JSON.stringify(out).length).toBeLessThanOrEqual(CHAT.maxStoredBytes);
    expect(out.length).toBeGreaterThan(0);
  });
  it("handles empty input", () => expect(trimHistory([])).toEqual([]));
});

describe("safeText (untrusted document content)", () => {
  it("removes control characters, keeps newlines and tabs, and truncates", () => {
    expect(safeText("a\u0000b\u0007c\nd\te")).toBe("abc\nd\te");
    const out = safeText("x".repeat(10_000), 100);
    expect(out.length).toBeLessThan(130);
    expect(out.endsWith("[truncated]")).toBe(true);
  });
});

describe("config flags", () => {
  it("defaults and overrides", () => {
    vi.unstubAllEnvs();
    expect(chatEnabled()).toBe(true);
    expect(modelId()).toBe("openai/gpt-oss-120b");
    expect(dailyBudget()).toBe(150_000);
    vi.stubEnv("CHAT_ENABLED", "off");
    vi.stubEnv("GROQ_MODEL", " llama-3.3-70b-versatile ");
    vi.stubEnv("CHAT_DAILY_TOKEN_BUDGET", "123456");
    expect(chatEnabled()).toBe(false);
    expect(modelId()).toBe("llama-3.3-70b-versatile");
    expect(dailyBudget()).toBe(123_456);
    vi.stubEnv("CHAT_DAILY_TOKEN_BUDGET", "nonsense");
    expect(dailyBudget()).toBe(150_000);
    vi.unstubAllEnvs();
  });
  it("defaults stay inside Groq's free plan for the default model (200,000 tokens/day)", () => {
    expect(CHAT.defaultDailyBudget).toBeLessThanOrEqual(200_000 * 0.8);
    expect(CHAT.turnReserve).toBeLessThanOrEqual(CHAT.turnTokenCap);
  });
  it("the mock model and the bot-check opt-out never apply on Vercel", () => {
    vi.stubEnv("ALLOW_CHAT_MOCK", "1");
    vi.stubEnv("CHAT_BOTID", "off");
    expect(mockModelEnabled()).toBe(true);
    expect(botIdEnforced()).toBe(false);
    vi.stubEnv("VERCEL", "1");
    expect(mockModelEnabled()).toBe(false);
    expect(botIdEnforced()).toBe(true);
    vi.unstubAllEnvs();
    expect(botIdEnforced()).toBe(true); // enforced by default
  });
  it("limits match the agreed plan", () => {
    expect(CHAT).toMatchObject({
      maxOutputTokens: 2000,
      maxToolCallsPerTurn: 8,
      maxMessageChars: 2000,
      historyWindow: 12,
      ipDailyTokens: 40_000,
      defaultDailyBudget: 150_000,
      turnTokenCap: 16_000,
      turnReserve: 8_000,
    });
  });
});

describe("model prices", () => {
  it("the default model is priced and the worst case follows the dearer rate", async () => {
    const { MODEL_PRICES, worstCaseCostUsd } = await import("@/lib/chat/model-prices");
    expect(MODEL_PRICES["openai/gpt-oss-120b"]).toMatchObject({ input: 0.15, output: 0.6 });
    expect(worstCaseCostUsd("openai/gpt-oss-120b", 500_000)).toBeCloseTo(0.3, 10);
    expect(worstCaseCostUsd("llama-3.3-70b-versatile", 1_000_000)).toBeCloseTo(0.79, 10);
    expect(worstCaseCostUsd("qwen/qwen3.6-27b", 500_000)).toBeCloseTo(1.5, 10);
    expect(worstCaseCostUsd("unknown", 10)).toBeNull();
    expect(worstCaseCostUsd("openai/gpt-oss-120b", -1)).toBeNull();
  });
  it("every listed model has sane positive prices and cached input is never dearer than input", async () => {
    const { MODEL_PRICES } = await import("@/lib/chat/model-prices");
    for (const p of Object.values(MODEL_PRICES)) {
      expect(p.input).toBeGreaterThan(0);
      expect(p.output).toBeGreaterThan(0);
      if (p.cachedInput !== undefined) expect(p.cachedInput).toBeLessThanOrEqual(p.input);
    }
  });
});
