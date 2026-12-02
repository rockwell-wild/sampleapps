"use client";

import { create } from "zustand";
import type { ApiLogEvent } from "./types";

const MAX_EVENTS = 500;

interface ApiLogState {
  events: ApiLogEvent[];
  push: (e: ApiLogEvent) => void;
  clear: () => void;
}

/**
 * Client-side ring buffer of API events. The fetch wrapper pushes UI calls here; the chat
 * stream pushes chatbot tool calls (milestone 7). The dock/pop-out panel reads this store
 * (milestone 6).
 */
export const useApiLog = create<ApiLogState>((set) => ({
  events: [],
  push: (e) =>
    set((s) => {
      const events = [...s.events, e];
      return { events: events.length > MAX_EVENTS ? events.slice(-MAX_EVENTS) : events };
    }),
  clear: () => set({ events: [] }),
}));
