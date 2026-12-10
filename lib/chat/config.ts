import "server-only";

/**
 * Chatbot limits. Defaults match the agreed plan; the daily token budget is env-configurable and
 * the model is chosen with GROQ_MODEL.
 */
export const CHAT = {
  /** Groq's tool-use table lists this as tool-calling capable; cost/quality choice documented in the README. */
  defaultModel: "openai/gpt-oss-120b",
  /**
   * Per step, reasoning included: gpt-oss spends reasoning tokens from this same allowance, so 800 left
   * a tool-heavy final step with nothing to write the answer with (finishReason "length").
   */
  maxOutputTokens: 2000,
  maxToolCallsPerTurn: 8,
  maxMessageChars: 2000,
  /** Messages sent to the model (older ones stay stored but are not replayed). */
  historyWindow: 12,
  /** Messages kept per session. */
  storedMessages: 40,
  maxStoredBytes: 200 * 1024,
  /** The loop stops once one turn has used this many tokens. */
  turnTokenCap: 16_000,
  /** Reserved against the budgets before a turn starts; settled with real usage afterwards. */
  turnReserve: 8_000,
  /** Paste mode reserves more: an 8,000 character email in, up to 2,000 tokens out, and one repair retry. */
  pasteReserve: 12_000,
  ipDailyTokens: 40_000,
  defaultDailyBudget: 150_000,
  requestTimeoutMs: 45_000,
  maxToolOutputChars: 3_500,
  pendingTtlMs: 10 * 60 * 1000,
  maxPending: 10,
} as const;

const flag = (v: string | undefined, dflt: boolean) =>
  v === undefined || v === "" ? dflt : !["0", "false", "off", "no"].includes(v.toLowerCase());

/** Kill switch: CHAT_ENABLED=false disables the assistant without a redeploy of code. */
export const chatEnabled = (): boolean => flag(process.env.CHAT_ENABLED, true);

export const dailyBudget = (): number => {
  const n = Number(process.env.CHAT_DAILY_TOKEN_BUDGET);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : CHAT.defaultDailyBudget;
};

export const modelId = (): string => process.env.GROQ_MODEL?.trim() || CHAT.defaultModel;

/**
 * Provider options for the chat model. The gpt-oss models are reasoning models: "low" effort keeps their
 * reasoning short so the answer fits in maxOutputTokens. `reasoning_effort` is only sent to them, because
 * other Groq models (for example Llama) reject the parameter, and GROQ_MODEL may name any of them.
 */
export const chatProviderOptions = (id: string = modelId()) =>
  id.includes("gpt-oss") ? { groq: { reasoningEffort: "low" as const } } : undefined;

export const groqKeyConfigured = (): boolean => Boolean(process.env.GROQ_API_KEY);

/** The scripted test model: only when explicitly enabled and never on Vercel. */
export const mockModelEnabled = (): boolean =>
  process.env.ALLOW_CHAT_MOCK === "1" && !process.env.VERCEL;

/**
 * Bot protection is enforced everywhere except an explicit test-server opt-out (CHAT_BOTID=off).
 * The opt-out is ignored on Vercel, so it can never weaken a deployment.
 */
export const botIdEnforced = (): boolean =>
  Boolean(process.env.VERCEL) || process.env.CHAT_BOTID !== "off";
