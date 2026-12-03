"use client";

import { CHAT_WIDTH, useChatUi } from "@/lib/chat/ui-store";
import { usePanel } from "./panel-store";

/** Space the page must leave free so the docked panel never covers content. Used by the shell. */
export function usePanelInsets(): { paddingBottom?: number; paddingRight?: number } {
  const dock = usePanel((s) => s.dock);
  const size = usePanel((s) => s.size);
  const minimized = usePanel((s) => s.minimized);
  const popped = usePanel((s) => s.popped);
  const chatOpen = useChatUi((s) => s.open);
  const chat = chatOpen ? CHAT_WIDTH : 0;
  const open = !minimized && popped === "none";
  if (!open) return chat ? { paddingRight: chat } : {};
  return dock === "bottom"
    ? { paddingBottom: size.bottom, ...(chat ? { paddingRight: chat } : {}) }
    : { paddingRight: size.right + chat };
}
