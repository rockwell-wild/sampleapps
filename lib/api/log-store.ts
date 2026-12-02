"use client";

import { create } from "zustand";
import type { ApiLogEvent } from "./types";

export const MAX_EVENTS = 300;

const keyOf = (e: ApiLogEvent) => `${e.id}|${e.at}`;

type Listener = (e: ApiLogEvent) => void;
const localListeners = new Set<Listener>();
const clearListeners = new Set<() => void>();

/** Subscribe to events produced in THIS window (not ones ingested from another window). */
export const onLocalEvent = (cb: Listener) => {
  localListeners.add(cb);
  return () => void localListeners.delete(cb);
};
export const onLocalClear = (cb: () => void) => {
  clearListeners.add(cb);
  return () => void clearListeners.delete(cb);
};

interface ApiLogState {
  events: ApiLogEvent[];
  /** An event produced here (UI call, or a chatbot tool call streamed into this window). Broadcast to other windows. */
  push: (e: ApiLogEvent) => void;
  /** An event that came from another window. Not re-broadcast. Duplicates are ignored. */
  ingest: (e: ApiLogEvent) => void;
  replaceAll: (events: ApiLogEvent[]) => void;
  clear: () => void;
  clearSilently: () => void;
}

const append = (events: ApiLogEvent[], e: ApiLogEvent): ApiLogEvent[] => {
  if (events.some((x) => keyOf(x) === keyOf(e))) return events;
  const next = [...events, e];
  return next.length > MAX_EVENTS ? next.slice(-MAX_EVENTS) : next;
};

/**
 * Ring buffer of API events. The fetch wrapper pushes UI calls; the chat stream pushes chatbot
 * tool calls (milestone 7); other windows (the pop-out panel) are fed over a BroadcastChannel.
 */
export const useApiLog = create<ApiLogState>((set, get) => ({
  events: [],
  push: (e) => {
    const before = get().events;
    const next = append(before, e);
    if (next === before) return;
    set({ events: next });
    localListeners.forEach((cb) => cb(e));
  },
  ingest: (e) => set((s) => ({ events: append(s.events, e) })),
  replaceAll: (events) => set({ events: events.slice(-MAX_EVENTS) }),
  clear: () => {
    set({ events: [] });
    clearListeners.forEach((cb) => cb());
  },
  clearSilently: () => set({ events: [] }),
}));
