/**
 * Groq text model prices in USD per 1M tokens, as supplied by the project owner from Groq's pricing
 * page on 2026-12-03. Used only to explain what the token budgets cost; the hard caps themselves are in
 * tokens, so a wrong or stale price can never let spending run past a cap. Re-check before relying on it.
 */
export interface ModelPrice {
  name: string;
  input: number;
  output: number;
  /** Price for cached input tokens, when Groq lists one. */
  cachedInput?: number;
}

export const MODEL_PRICES: Record<string, ModelPrice> = {
  "llama-3.1-8b-instant": { name: "Llama 3.1 8B Instant", input: 0.05, output: 0.08 },
  "openai/gpt-oss-20b": { name: "GPT-OSS 20B", input: 0.075, output: 0.3, cachedInput: 0.0375 },
  "openai/gpt-oss-safeguard-20b": { name: "GPT-OSS Safeguard 20B", input: 0.075, output: 0.3 },
  "openai/gpt-oss-120b": { name: "GPT-OSS 120B", input: 0.15, output: 0.6, cachedInput: 0.075 },
  "llama-3.3-70b-versatile": { name: "Llama 3.3 70B Versatile", input: 0.59, output: 0.79 },
  "qwen/qwen3.6-27b": { name: "Qwen 3.6 27B", input: 0.6, output: 3.0 },
};

/**
 * The most a number of tokens can cost on a model: every token billed at the dearer of input and
 * output. Returns null for a model that is not in the table.
 */
export function worstCaseCostUsd(modelId: string, tokens: number): number | null {
  const p = MODEL_PRICES[modelId];
  if (!p || !Number.isFinite(tokens) || tokens < 0) return null;
  return (tokens * Math.max(p.input, p.output)) / 1_000_000;
}
