"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import {
  ArrowDownToLine,
  ArrowRightToLine,
  ExternalLink,
  Minimize2,
  PictureInPicture2,
  Terminal,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useApiLog } from "@/lib/api/log-store";
import { startLogSync } from "@/lib/api/log-sync";
import { clampSize, maxSize, MIN_PANEL, resizeByKey, sizeFromPointer } from "@/lib/api/panel-size";
import { CHAT_WIDTH, useChatUi } from "@/lib/chat/ui-store";
import { cn } from "@/lib/utils";
import { PanelBody } from "./panel-body";
import { usePanel } from "./panel-store";
import { copyStylesInto, pipApi } from "./pip";

const noop = () => () => {};
const hasPip = () => pipApi() !== null;

function useViewport(): { w: number; h: number } {
  const raw = useSyncExternalStore(
    (cb) => {
      window.addEventListener("resize", cb);
      return () => window.removeEventListener("resize", cb);
    },
    () => `${window.innerWidth}x${window.innerHeight}`,
    () => "1280x800",
  );
  const [w, h] = raw.split("x").map(Number);
  return { w: w!, h: h! };
}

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

export function ApiPanel() {
  const dock = usePanel((s) => s.dock);
  const size = usePanel((s) => s.size);
  const minimized = usePanel((s) => s.minimized);
  const popped = usePanel((s) => s.popped);
  const { setDock, setSize, setMinimized, setPopped } = usePanel.getState();
  const count = useApiLog((s) => s.events.length);
  const viewport = useViewport();
  const chatOpen = useChatUi((s) => s.open);
  const chatOffset = chatOpen ? CHAT_WIDTH : 0;
  const pipSupported = useSyncExternalStore(noop, hasPip, () => false);
  const [note, setNote] = useState("");
  const [pipWin, setPipWin] = useState<Window | null>(null);
  const popRef = useRef<Window | null>(null);

  // Restore saved dock and size after hydration, and sync with the pop-out window.
  useEffect(() => {
    void usePanel.persist.rehydrate();
  }, []);
  useEffect(
    () =>
      startLogSync({
        role: "main",
        onPopout: (open) => !open && usePanel.getState().setPopped("none"),
      }),
    [],
  );

  const bringBack = useCallback(() => {
    popRef.current?.close();
    popRef.current = null;
    pipWin?.close();
    setPipWin(null);
    usePanel.getState().setPopped("none");
    usePanel.getState().setMinimized(false);
  }, [pipWin]);

  // If the pop-out window is closed by the user, dock the panel again.
  useEffect(() => {
    if (popped !== "window") return;
    const t = setInterval(() => {
      if (!popRef.current || popRef.current.closed) {
        popRef.current = null;
        usePanel.getState().setPopped("none");
      }
    }, 800);
    return () => clearInterval(t);
  }, [popped]);

  function popOut() {
    const w = window.open("/api-panel", "q2c-api-panel", "popup=yes,width=980,height=720");
    if (!w) {
      setNote(
        "The browser blocked the pop-up. Allow pop-ups for this site, or keep using the docked panel.",
      );
      return;
    }
    setNote("");
    popRef.current = w;
    setPopped("window");
  }

  async function floatOnTop() {
    const api = pipApi();
    if (!api) return;
    try {
      const w = await api.requestWindow({ width: 460, height: 560 });
      copyStylesInto(w.document);
      w.addEventListener("pagehide", () => {
        setPipWin(null);
        usePanel.getState().setPopped("none");
      });
      setPipWin(w);
      setPopped("pip");
      setNote("");
    } catch {
      setNote("The floating window could not be opened in this browser.");
    }
  }

  const startDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) =>
      setSize(
        dock,
        sizeFromPointer(
          dock,
          { x: ev.clientX, y: ev.clientY },
          { w: window.innerWidth, h: window.innerHeight },
        ),
      );
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };

  const onHandleKey = (e: React.KeyboardEvent) => {
    const next = resizeByKey(dock, size[dock], e.key, e.shiftKey, viewport);
    if (next !== null) {
      e.preventDefault();
      setSize(dock, next);
    }
  };

  /* ---------------------------- minimized / popped tabs --------------------------- */
  if (popped !== "none") {
    return (
      <>
        <div
          className="fixed bottom-3 right-3 z-40 flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm shadow-lg"
          data-testid="api-popped-tab"
        >
          <Terminal aria-hidden className="size-4" />
          <span>API panel is {popped === "pip" ? "floating" : "open in another window"}</span>
          <Button size="sm" variant="outline" onClick={bringBack}>
            Bring back
          </Button>
        </div>
        {popped === "pip" && pipWin
          ? createPortal(
              <PanelBody
                empty="Calls from the app stream here."
                controls={
                  <Button size="sm" variant="ghost" onClick={bringBack}>
                    Dock
                  </Button>
                }
              />,
              pipWin.document.body,
            )
          : null}
      </>
    );
  }

  if (minimized) {
    return (
      <div className="fixed bottom-3 z-40" style={{ right: 12 + chatOffset }}>
        <button
          type="button"
          aria-expanded={false}
          onClick={() => setMinimized(false)}
          className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium shadow-lg hover:bg-muted"
          data-testid="api-panel-tab"
        >
          <Terminal aria-hidden className="size-4" />
          API calls
          <span
            className="rounded-full bg-primary px-2 py-0.5 text-xs text-primary-foreground tabular-nums"
            data-testid="api-tab-count"
          >
            {count}
          </span>
        </button>
        {note ? (
          <p
            role="status"
            className="mt-2 max-w-xs rounded-md border border-border bg-card p-2 text-xs shadow"
          >
            {note}
          </p>
        ) : null}
      </div>
    );
  }

  /* ---------------------------------- docked panel -------------------------------- */
  const current = clampSize(dock, size[dock], viewport);
  const bottom = dock === "bottom";
  return (
    <section
      role="region"
      aria-label="API calls panel"
      data-testid="api-panel"
      data-dock={dock}
      className={cn(
        "fixed z-40 border-border bg-card shadow-2xl",
        bottom ? "inset-x-0 bottom-0 border-t" : "inset-y-0 right-0 border-l",
      )}
      style={
        bottom ? { height: current, right: chatOffset } : { width: current, right: chatOffset }
      }
    >
      <div
        role="separator"
        tabIndex={0}
        aria-label="Resize API panel"
        aria-orientation={bottom ? "horizontal" : "vertical"}
        aria-valuemin={MIN_PANEL}
        aria-valuemax={maxSize(dock, viewport)}
        aria-valuenow={current}
        onPointerDown={startDrag}
        onKeyDown={onHandleKey}
        data-testid="api-resize-handle"
        className={cn(
          "absolute z-10 bg-transparent hover:bg-primary/40 focus-visible:bg-primary/60",
          bottom
            ? "inset-x-0 -top-1 h-2 cursor-ns-resize"
            : "inset-y-0 -left-1 w-2 cursor-ew-resize",
        )}
      />
      <PanelBody
        controls={
          <>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setDock(bottom ? "right" : "bottom")}
              aria-label={bottom ? "Dock to the right" : "Dock to the bottom"}
              title={bottom ? "Dock to the right" : "Dock to the bottom"}
            >
              {bottom ? (
                <ArrowRightToLine aria-hidden className="size-4" />
              ) : (
                <ArrowDownToLine aria-hidden className="size-4" />
              )}
              <span className="hidden sm:inline">{bottom ? "Dock right" : "Dock bottom"}</span>
            </Button>
            <Button size="sm" variant="ghost" onClick={popOut}>
              <ExternalLink aria-hidden className="size-4" />
              <span className="hidden sm:inline">Pop out</span>
            </Button>
            {pipSupported ? (
              <Button size="sm" variant="ghost" onClick={() => void floatOnTop()}>
                <PictureInPicture2 aria-hidden className="size-4" />
                <span className="hidden sm:inline">Float on top</span>
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setMinimized(true)}
              aria-label="Minimize API panel"
            >
              <Minimize2 aria-hidden className="size-4" />
              <span className="hidden sm:inline">Minimize</span>
            </Button>
          </>
        }
      />
      {note ? (
        <p
          role="status"
          className="absolute bottom-2 left-3 rounded-md border border-border bg-card px-2 py-1 text-xs shadow"
        >
          {note}
        </p>
      ) : null}
    </section>
  );
}
