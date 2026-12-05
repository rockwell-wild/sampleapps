"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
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

/** Below the `sm` breakpoint the drawer covers the whole screen, so it behaves as a modal there. */
const FULL_SCREEN = "(max-width: 639.98px)";

function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const update = () => setMatches(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, [query]);
  return matches;
}

export function ChatDrawer() {
  const open = useChatUi((s) => s.open);
  const mounted = useChatUi((s) => s.mounted);
  const setOpen = useChatUi((s) => s.setOpen);
  const ref = useRef<HTMLElement>(null);
  const modal = useMedia(FULL_SCREEN) && open;

  // The panel stays mounted between opens, so its own mount-time focus runs once: focus the message
  // box every time the drawer opens.
  useEffect(() => {
    if (open) ref.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus();
  }, [open]);

  // Full screen, the page behind cannot be reached: everything outside the drawer is inert (live
  // regions excepted, so toasts are still announced) until it closes.
  useEffect(() => {
    if (!modal || !ref.current) return;
    const made: Element[] = [];
    for (let el: Element | null = ref.current; el && el !== document.body; el = el.parentElement) {
      for (const sibling of Array.from(el.parentElement?.children ?? [])) {
        if (sibling === el || sibling.hasAttribute("inert") || sibling.matches("[aria-live]"))
          continue;
        sibling.setAttribute("inert", "");
        made.push(sibling);
      }
    }
    return () => made.forEach((e) => e.removeAttribute("inert"));
  }, [modal]);

  if (!mounted) return null;
  return (
    <aside
      ref={ref}
      id="assistant-drawer"
      aria-label="Assistant"
      role={modal ? "dialog" : undefined}
      aria-modal={modal || undefined}
      hidden={!open}
      data-testid="chat-drawer"
      onKeyDown={(e) => {
        if (modal && e.key === "Escape") setOpen(false);
      }}
      className="fixed inset-y-0 right-0 z-50 border-l border-border bg-card shadow-2xl"
      style={{ width: `min(${CHAT_WIDTH}px, 100vw)` }}
    >
      <ChatPanel onClose={() => setOpen(false)} />
    </aside>
  );
}
