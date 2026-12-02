"use client";

import { create } from "zustand";

interface QtcUiState {
  /** Simulates role-based visibility: hides cost and margin when false. */
  showMargin: boolean;
  setShowMargin: (v: boolean) => void;
}

export const useQtcUi = create<QtcUiState>((set) => ({
  showMargin: true,
  setShowMargin: (showMargin) => set({ showMargin }),
}));
