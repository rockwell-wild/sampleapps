"use client";

import "@/lib/zod-config";
import { z } from "zod";
import { MAX_BODY_BYTES, clipBody } from "./log-format";
import { onLocalClear, onLocalEvent, useApiLog } from "./log-store";
import type { ApiLogEvent } from "./types";

/**
 * Keeps the docked panel and the pop-out window in sync over a same-origin BroadcastChannel,
 * and lets other same-origin windows contribute events. Everything received is validated and
 * size-limited before it reaches the store.
 */
export const LOG_CHANNEL = "q2c-api-log";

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

export interface SyncOptions {
  role: "main" | "popout";
  onPopout?: (open: boolean) => void;
}

export function startLogSync({ role, onPopout }: SyncOptions): () => void {
  if (typeof BroadcastChannel === "undefined") return () => {};
  const ch = new BroadcastChannel(LOG_CHANNEL);
  const store = useApiLog;
  const send = (m: LogMessage) => ch.postMessage(m);

  const offEvent = onLocalEvent((event) => send({ t: "event", event: event as never }));
  const offClear = onLocalClear(() => send({ t: "clear" }));

  ch.onmessage = (ev) => {
    const msg = parseLogMessage(ev.data);
    if (!msg) return;
    switch (msg.t) {
      case "event":
        store.getState().ingest(sanitizeEvent(msg.event));
        break;
      case "hello":
        if (role === "main") send({ t: "snapshot", events: store.getState().events as never });
        break;
      case "snapshot":
        if (role === "popout") store.getState().replaceAll(msg.events.map(sanitizeEvent));
        break;
      case "clear":
        store.getState().clearSilently();
        break;
      case "popout":
        onPopout?.(msg.open);
        break;
    }
  };

  if (role === "popout") {
    send({ t: "popout", open: true });
    send({ t: "hello" });
  }
  const announceClose = () => {
    if (role === "popout") send({ t: "popout", open: false });
  };
  if (role === "popout") window.addEventListener("pagehide", announceClose);

  return () => {
    offEvent();
    offClear();
    if (role === "popout") window.removeEventListener("pagehide", announceClose);
    announceClose();
    ch.close();
  };
}
