"use client";

import { create } from "zustand";

export interface Toast {
  id: number;
  message: string;
  action?: { label: string; run: () => Promise<void> | void };
}

interface ToastState {
  toasts: Toast[];
  push: (t: Omit<Toast, "id">) => void;
  dismiss: (id: number) => void;
}

let next = 1;

/** A small queue of confirmations ("Moved to the recycle bin. Undo"). Shown by the Toaster in the app shell. */
export const useToasts = create<ToastState>((set) => ({
  toasts: [],
  push: (t) => set((s) => ({ toasts: [...s.toasts.slice(-2), { ...t, id: next++ }] })),
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })),
}));
