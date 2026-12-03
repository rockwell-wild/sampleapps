"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef } from "react";
import { MessagesSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CHAT_WIDTH, useChatUi } from "@/lib/chat/ui-store";

// The AI SDK client and chat UI are fetched only when the assistant is first opened.
const ChatPanel = dynamic(() => import("./chat-panel"), {
  ssr: false,
  loading: () => (
    <p className="p-4 text-sm text-muted-foreground" role="status">
      Loading assistant…
    </p>
  ),
});

export function ChatToggle() {
  const open = useChatUi((s) => s.open);
  const setOpen = useChatUi((s) => s.setOpen);
  const ref = useRef<HTMLButtonElement>(null);
  // Give focus back to the button when the drawer closes.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open) ref.current?.focus();
    wasOpen.current = open;
  }, [open]);
  return (
    <Button
      ref={ref}
      variant="outline"
      size="sm"
      aria-expanded={open}
      aria-controls="assistant-drawer"
      onClick={() => setOpen(!open)}
      data-testid="chat-toggle"
    >
      <MessagesSquare aria-hidden className="size-4" />
      <span className="max-sm:sr-only">Assistant</span>
    </Button>
  );
}

export function ChatDrawer() {
  const open = useChatUi((s) => s.open);
  const mounted = useChatUi((s) => s.mounted);
  const setOpen = useChatUi((s) => s.setOpen);
  if (!mounted) return null;
  return (
    <aside
      id="assistant-drawer"
      aria-label="Assistant"
      hidden={!open}
      data-testid="chat-drawer"
      className="fixed inset-y-0 right-0 z-50 border-l border-border bg-card shadow-2xl"
      style={{ width: `min(${CHAT_WIDTH}px, 100vw)` }}
    >
      <ChatPanel onClose={() => setOpen(false)} />
    </aside>
  );
}
