"use client";

import { useSyncExternalStore } from "react";
import { SETTINGS_KEY } from "./theme-bootstrap";

export interface Settings {
  theme: "system" | "light" | "dark";
  /** Density a list starts with when you have not changed it there. */
  density: "comfortable" | "compact";
  /** Show the assistant button and drawer. */
  assistant: boolean;
  /** Show the API panel tab. */
  apiPanel: boolean;
  /** Highlight the one recommended next action. Off for people who want to explore freely. */
  guidedPath: boolean;
}

export { SETTINGS_KEY };
export const DEFAULT_SETTINGS: Settings = {
  theme: "system",
  density: "comfortable",
  assistant: true,
  apiPanel: true,
  guidedPath: true,
};

/** Preferences only, kept in this browser. No record data. */
function parse(raw: string | null): Settings {
  if (!raw) return DEFAULT_SETTINGS;
  try {
    const v = JSON.parse(raw) as Partial<Settings>;
    return {
      theme: v.theme === "light" || v.theme === "dark" ? v.theme : "system",
      density: v.density === "compact" ? "compact" : "comfortable",
      assistant: v.assistant !== false,
      apiPanel: v.apiPanel !== false,
      guidedPath: v.guidedPath !== false,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

let cachedRaw: string | null | undefined;
let cached: Settings = DEFAULT_SETTINGS;
const listeners = new Set<() => void>();

export function getSettings(): Settings {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(SETTINGS_KEY);
  } catch {
    /* storage unavailable: defaults */
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cached = parse(raw);
  }
  return cached;
}

export function applyTheme(theme: Settings["theme"]) {
  if (theme === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

export function updateSettings(patch: Partial<Settings>) {
  const next = { ...getSettings(), ...patch };
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  } catch {
    /* not remembered */
  }
  applyTheme(next.theme);
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
}

export function useSettings(): Settings {
  return useSyncExternalStore(subscribe, getSettings, () => DEFAULT_SETTINGS);
}
