"use client";

import { useEffect, useRef } from "react";
import { create } from "zustand";

export const WORKSPACE_SHARED = "q2c:workspace-shared";
export const POLL_MS = 4000;

interface WorkspaceState {
  shared: boolean;
  peers: { name: string }[];
}
export const useWorkspace = create<WorkspaceState>(() => ({ shared: false, peers: [] }));

const editing = () => {
  const el = document.activeElement;
  return (
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    el instanceof HTMLSelectElement ||
    (el instanceof HTMLElement && el.isContentEditable)
  );
};

/**
 * Keeps this device in step with the others on a shared workspace. It asks once on load whether the
 * workspace is shared and polls only if it is, so an ordinary visit costs one request. A change made on
 * another device triggers `onRemoteChange` (a refresh); changes made on this device never do. If the
 * visitor is typing, the refresh waits for them to stop, so a form is never wiped under their hands.
 * Plain fetch on purpose: a heartbeat every few seconds would bury the API panel.
 */
export function useWorkspaceSync(onRemoteChange: () => void) {
  const cb = useRef(onRemoteChange);
  useEffect(() => {
    cb.current = onRemoteChange;
  });

  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    let baseline: string | null = null;
    let pending = false;

    async function tick() {
      timer = undefined;
      if (stopped) return;
      if (document.visibilityState === "visible") {
        try {
          const res = await fetch("/api/v1/workspace", {
            credentials: "same-origin",
            headers: { accept: "application/json" },
          });
          if (res.ok) {
            const s = (await res.json()) as {
              shared: boolean;
              rev: string;
              peers: { name: string }[];
            };
            useWorkspace.setState({ shared: s.shared, peers: s.peers });
            if (!s.shared) return; // nothing to watch; sharing again restarts the loop
            if (baseline === null) baseline = s.rev;
            else if (s.rev !== baseline) {
              baseline = s.rev;
              pending = true;
            }
          }
        } catch {
          /* offline or a blip: try again next tick */
        }
        if (pending && !editing()) {
          pending = false;
          cb.current();
        }
      }
      timer = window.setTimeout(() => void tick(), POLL_MS);
    }

    const start = () => {
      if (timer === undefined && !stopped) void tick();
    };
    const wake = () => {
      if (document.visibilityState === "visible" && timer !== undefined) {
        window.clearTimeout(timer);
        timer = undefined;
        void tick();
      }
    };
    void tick();
    window.addEventListener(WORKSPACE_SHARED, start);
    document.addEventListener("visibilitychange", wake);
    return () => {
      stopped = true;
      if (timer !== undefined) window.clearTimeout(timer);
      window.removeEventListener(WORKSPACE_SHARED, start);
      document.removeEventListener("visibilitychange", wake);
    };
  }, []);
}
