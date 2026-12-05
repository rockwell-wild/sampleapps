"use client";

import { onLocalClear, onLocalEvent, useApiLog } from "./log-store";
import type { LogMessage } from "./log-sync-schema";

type Sanitize = (typeof import("./log-sync-schema"))["sanitizeEvent"];

/**
 * Keeps the docked panel and the pop-out window in sync over a same-origin BroadcastChannel,
 * and lets other same-origin windows contribute events. Everything received is validated and
 * size-limited before it reaches the store.
 */
export const LOG_CHANNEL = "q2c-api-log";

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

  // The validator (and zod with it) loads on the first message: most visits never open a pop-out.
  // Every message waits on the same promise, so they are still handled in arrival order.
  let validator: Promise<typeof import("./log-sync-schema")> | null = null;
  ch.onmessage = (ev) => {
    validator ??= import("./log-sync-schema");
    void validator.then(({ parseLogMessage, sanitizeEvent }) => {
      const msg = parseLogMessage(ev.data);
      if (msg) handle(msg, sanitizeEvent);
    });
  };
  function handle(msg: LogMessage, sanitizeEvent: Sanitize) {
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
  }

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
