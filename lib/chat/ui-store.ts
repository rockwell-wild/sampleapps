"use client";

import { create } from "zustand";

/** Width of the assistant drawer; the page and the API panel make room for it. */
export const CHAT_WIDTH = 420;

interface ChatUi {
  open: boolean;
  /** Mounted once opened so the conversation survives closing the drawer. */
  mounted: boolean;
  setOpen: (o: boolean) => void;
}

export const useChatUi = create<ChatUi>((set) => ({
  open: false,
  mounted: false,
  setOpen: (open) => set((s) => ({ open, mounted: s.mounted || open })),
}));
