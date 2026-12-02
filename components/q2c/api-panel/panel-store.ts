"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { DEFAULT_FILTERS, type LogFilters } from "@/lib/api/log-format";
import { DEFAULT_SIZE, type Dock } from "@/lib/api/panel-size";

export type PopState = "none" | "window" | "pip";

interface PanelState {
  dock: Dock;
  size: { bottom: number; right: number };
  /** Starts minimized to a tab so the demo is not cluttered; one click opens it. */
  minimized: boolean;
  popped: PopState;
  filters: LogFilters;
  setDock: (d: Dock) => void;
  setSize: (d: Dock, n: number) => void;
  setMinimized: (m: boolean) => void;
  setPopped: (p: PopState) => void;
  setFilters: (f: Partial<LogFilters>) => void;
}

/** Only dock and size persist (localStorage). Nothing about the calls themselves is stored. */
export const usePanel = create<PanelState>()(
  persist(
    (set) => ({
      dock: "bottom",
      size: { ...DEFAULT_SIZE },
      minimized: true,
      popped: "none",
      filters: DEFAULT_FILTERS,
      setDock: (dock) => set({ dock }),
      setSize: (d, n) => set((s) => ({ size: { ...s.size, [d]: n } })),
      setMinimized: (minimized) => set({ minimized }),
      setPopped: (popped) => set({ popped }),
      setFilters: (f) => set((s) => ({ filters: { ...s.filters, ...f } })),
    }),
    {
      name: "q2c-api-panel",
      version: 1,
      skipHydration: true,
      partialize: (s) => ({ dock: s.dock, size: s.size }),
    },
  ),
);
