import "server-only";
import { getStore } from "@/lib/store";
import { ensureBootstrapped, preloadEnabled } from "./bootstrap";

/**
 * Starts the sample-data preload for a session without waiting for its first API call. The proxy
 * runs this after the first page response is sent, so seeding overlaps with the browser loading
 * the app. API requests that arrive meanwhile wait on the same latch, so nothing is seeded twice
 * and no one sees partial data. Safe to call more than once.
 */
export async function warmSession(sid: string): Promise<void> {
  if (!preloadEnabled()) return;
  try {
    await ensureBootstrapped({
      requestId: "warm",
      sid,
      ip: "",
      source: "ui",
      store: getStore(),
      params: {},
    });
  } catch (e) {
    console.error("[warm] preload failed", e instanceof Error ? e.message : "unknown");
  }
}
