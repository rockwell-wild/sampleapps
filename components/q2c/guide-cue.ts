"use client";

import { useSettings } from "@/lib/q2c/settings";

/** Spread onto the single recommended action. Empty when the guided path is off. */
export function useGuideProps(active: boolean): { "data-guide"?: "next" } {
  const { guidedPath } = useSettings();
  return active && guidedPath ? { "data-guide": "next" } : {};
}
