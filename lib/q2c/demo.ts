"use client";

import { create } from "zustand";

/**
 * The autoplay walkthrough. Kept in sessionStorage so it survives the full page navigations the
 * steps make, and so a reload mid-demo resumes rather than restarts. It holds ids only, no record data.
 */
export interface DemoRun {
  running: boolean;
  /** Index of the current step. */
  step: number;
  /** Paused by the viewer; the timer stops but the step stays. */
  paused: boolean;
  ids: { accountId?: string; orderId?: string; contractId?: string };
}

const KEY = "q2c-demo";
const IDLE: DemoRun = { running: false, step: 0, paused: false, ids: {} };

function load(): DemoRun {
  if (typeof window === "undefined") return IDLE;
  try {
    const v = JSON.parse(window.sessionStorage.getItem(KEY) ?? "null") as Partial<DemoRun> | null;
    if (!v || v.running !== true) return IDLE;
    return {
      running: true,
      step: Number.isInteger(v.step) ? Math.max(0, v.step as number) : 0,
      paused: v.paused === true,
      ids: typeof v.ids === "object" && v.ids ? v.ids : {},
    };
  } catch {
    return IDLE;
  }
}

interface DemoState extends DemoRun {
  hydrated: boolean;
  hydrate: () => void;
  start: () => void;
  goto: (step: number, ids?: DemoRun["ids"]) => void;
  setPaused: (paused: boolean) => void;
  stop: () => void;
}

function save(r: DemoRun) {
  try {
    if (r.running) window.sessionStorage.setItem(KEY, JSON.stringify(r));
    else window.sessionStorage.removeItem(KEY);
  } catch {
    // Storage blocked: the demo still runs, it just will not survive a reload.
  }
}

export const useDemo = create<DemoState>((set, get) => ({
  ...IDLE,
  hydrated: false,
  hydrate: () => set({ ...load(), hydrated: true }),
  start: () => {
    const next = { ...IDLE, running: true };
    save(next);
    set(next);
  },
  goto: (step, ids) => {
    const { running, paused, ids: prev } = get();
    const next = { running, paused, step, ids: { ...prev, ...ids } };
    save(next);
    set(next);
  },
  setPaused: (paused) => {
    const { running, step, ids } = get();
    save({ running, step, paused, ids });
    set({ paused });
  },
  stop: () => {
    save(IDLE);
    set(IDLE);
  },
}));
