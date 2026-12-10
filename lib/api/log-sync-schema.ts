"use client";

import "@/lib/zod-config";
import { z } from "zod";
import { MAX_BODY_BYTES, clipBody } from "./log-format";
import type { ApiLogEvent } from "./types";

/**
 * Validation for messages between the docked API panel and its pop-out. Loaded on the first message
 * (`log-sync.ts`), so zod is not part of every Quote-to-Cash page.
 */
const eventSchema = z.object({
  id: z.string().min(1).max(100),
  at: z.number().int().nonnegative(),
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
  path: z.string().min(1).max(2000),
  status: z.number().int().min(0).max(599),
  latencyMs: z.number().min(0).max(600_000),
  serverMs: z.number().min(0).max(600_000).optional(),
  source: z.enum(["ui", "chatbot"]),
  request: z.unknown(),
  response: z.unknown(),
});

const messageSchema = z.discriminatedUnion("t", [
  z.object({ t: z.literal("event"), event: eventSchema }),
  z.object({ t: z.literal("snapshot"), events: z.array(eventSchema).max(500) }),
  z.object({ t: z.literal("hello") }),
  z.object({ t: z.literal("clear") }),
  z.object({ t: z.literal("popout"), open: z.boolean() }),
]);

export type LogMessage = z.infer<typeof messageSchema>;

export function parseLogMessage(data: unknown): LogMessage | null {
  const r = messageSchema.safeParse(data);
  if (!r.success) return null;
  return r.data;
}

/** Bodies are clipped again on receipt so a rogue window cannot flood the store. */
export function sanitizeEvent(e: z.infer<typeof eventSchema>): ApiLogEvent {
  return {
    ...e,
    request: clipBody(e.request, MAX_BODY_BYTES),
    response: clipBody(e.response, MAX_BODY_BYTES),
  } as ApiLogEvent;
}
