import "server-only";
import { createGroq } from "@ai-sdk/groq";
import type { LanguageModel } from "ai";
import { mockModelEnabled, modelId } from "./config";

/**
 * The chat model. In production this is Groq via the direct provider, authenticated with
 * GROQ_API_KEY (read here only, never logged or sent to the client). A scripted model is used
 * only when ALLOW_CHAT_MOCK=1 on a non-Vercel test server.
 */
export async function getChatModel(): Promise<LanguageModel> {
  if (mockModelEnabled()) {
    const { createMockChatModel } = await import("./mock-model");
    return createMockChatModel();
  }
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new Error("GROQ_API_KEY is not set");
  return createGroq({ apiKey: key })(modelId());
}
