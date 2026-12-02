"use client";

import { useSyncExternalStore } from "react";

const noopSubscribe = () => () => {};

function detectWebGl(): boolean {
  try {
    const c = document.createElement("canvas");
    return Boolean(c.getContext("webgl2") ?? c.getContext("webgl"));
  } catch {
    return false;
  }
}

let webglCache: boolean | undefined;
const webglSnapshot = () => (webglCache ??= detectWebGl());

/** true / false once on the client; false during SSR (renders the static view first). */
export function useWebGl(): boolean {
  return useSyncExternalStore(noopSubscribe, webglSnapshot, () => false);
}

const RM_QUERY = "(prefers-reduced-motion: reduce)";

export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(RM_QUERY);
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia(RM_QUERY).matches,
    () => false,
  );
}
