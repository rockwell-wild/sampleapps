"use client";

import { useSyncExternalStore } from "react";

const noopSubscribe = () => () => {};

function detectWebGl(): boolean {
  try {
    const c = document.createElement("canvas");
    const gl = c.getContext("webgl2") ?? c.getContext("webgl");
    // Give the probe context back at once. Phone browsers allow only a few live contexts, and a
    // leaked probe is one the real scene then cannot have.
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return Boolean(gl);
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

/** Phones and tablets: a coarse primary pointer. They get a lighter render (see DeskCanvas). */
export function useCoarsePointer(): boolean {
  return useSyncExternalStore(
    () => () => {},
    () => window.matchMedia("(pointer: coarse)").matches,
    () => false,
  );
}
