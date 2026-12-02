import { vi } from "vitest";

export interface Chunk {
  type: string;
  [k: string]: unknown;
}

/** Parses an AI SDK UI message stream (server-sent events) into its JSON chunks. */
export async function readChunks(res: Response): Promise<Chunk[]> {
  const text = await res.text();
  return text
    .split("\n")
    .filter((l) => l.startsWith("data: ") && !l.includes("[DONE]"))
    .map((l) => JSON.parse(l.slice(6)) as Chunk);
}

export const toolOutputs = (chunks: Chunk[]) =>
  chunks
    .filter((c) => c.type === "tool-output-available")
    .map((c) => c.output as Record<string, any>);
export const toolNames = (chunks: Chunk[]) =>
  chunks.filter((c) => c.type === "tool-input-available").map((c) => c.toolName as string);
export const apiLogs = (chunks: Chunk[]) =>
  chunks.filter((c) => c.type === "data-apilog").map((c) => c.data as Record<string, any>);
export const textOf = (chunks: Chunk[]) =>
  chunks
    .filter((c) => c.type === "text-delta")
    .map((c) => c.delta as string)
    .join("");

export function chatEnv(extra: Record<string, string> = {}) {
  vi.stubEnv("ALLOW_MEMORY_STORE", "1");
  vi.stubEnv("SESSION_SECRET", "s".repeat(40));
  vi.stubEnv("ALLOW_CHAT_MOCK", "1");
  vi.stubEnv("CHAT_BOTID", "off");
  vi.stubEnv("CHAT_ENABLED", "true");
  vi.stubEnv("CHAT_DAILY_TOKEN_BUDGET", "500000");
  for (const [k, v] of Object.entries(extra)) vi.stubEnv(k, v);
}
