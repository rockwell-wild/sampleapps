"use client";

import { create } from "zustand";

/** Width of the assistant drawer; the page and the API panel make room for it. */
export const CHAT_WIDTH = 420;

/** Below the `sm` breakpoint the drawer covers the whole screen, so it behaves as a modal there. */
export const FULL_SCREEN = "(max-width: 639.98px)";

interface ChatUi {
  open: boolean;
  /** Mounted once opened so the conversation survives closing the drawer. */
  mounted: boolean;
  setOpen: (o: boolean) => void;
  /** Paste mode: the "Quote from email or RFP" box in place of the conversation. */
  paste: boolean;
  setPaste: (p: boolean) => void;
  /** Opens the assistant straight into paste mode (the Orders list entry). */
  openPaste: () => void;
}

export const useChatUi = create<ChatUi>((set) => ({
  open: false,
  mounted: false,
  setOpen: (open) => set((s) => ({ open, mounted: s.mounted || open })),
  paste: false,
  setPaste: (paste) => set({ paste }),
  openPaste: () => set({ open: true, mounted: true, paste: true }),
}));
