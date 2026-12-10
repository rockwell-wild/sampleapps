"use client";

import { useEffect } from "react";
import { Redo2, Undo2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useFamily } from "@/lib/family/store";

const mod = () =>
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "Cmd" : "Ctrl";

/** Undo and Redo, always visible, each naming the change it reverses. */
export function HistoryButtons() {
  const last = useFamily((s) => s.history.at(-1)?.label ?? null);
  const next = useFamily((s) => s.future.at(-1)?.label ?? null);
  const { undo, redo } = useFamily.getState();
  const k = mod();
  return (
    <div className="flex gap-1" role="group" aria-label="History">
      <Button
        type="button"
        variant="outline"
        disabled={!last}
        onClick={undo}
        aria-label={last ? `Undo: ${last}` : "Undo"}
        title={last ? `Undo: ${last} (${k}+Z)` : "Nothing to undo"}
        data-testid="undo"
      >
        <Undo2 className="size-4" aria-hidden="true" /> Undo
      </Button>
      <Button
        type="button"
        variant="outline"
        disabled={!next}
        onClick={redo}
        aria-label={next ? `Redo: ${next}` : "Redo"}
        title={next ? `Redo: ${next} (${k}+Shift+Z)` : "Nothing to redo"}
        data-testid="redo"
      >
        <Redo2 className="size-4" aria-hidden="true" /> Redo
      </Button>
    </div>
  );
}

const editable = (el: EventTarget | null) =>
  el instanceof HTMLElement &&
  (el.isContentEditable ||
    el.tagName === "TEXTAREA" ||
    el.tagName === "SELECT" ||
    (el.tagName === "INPUT" &&
      !["checkbox", "radio", "button", "submit", "range"].includes((el as HTMLInputElement).type)));

/**
 * Ctrl/Cmd+Z undoes, Ctrl/Cmd+Shift+Z and Ctrl+Y redo. Text fields keep their own undo for
 * typing, and an open dialog keeps the keys to itself.
 */
export function useHistoryKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || editable(e.target)) return;
      if (document.querySelector("dialog[open]")) return;
      const key = e.key.toLowerCase();
      const { undo, redo, history, future } = useFamily.getState();
      if (key === "z" && !e.shiftKey && history.length) {
        e.preventDefault();
        undo();
      } else if (((key === "z" && e.shiftKey) || (key === "y" && e.ctrlKey)) && future.length) {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

const VERB = { done: "", undone: "Undid: ", redone: "Redid: " } as const;

/**
 * Says what just changed and offers to reverse it. Stays 12 seconds, long enough to reach the
 * button by keyboard, and the toolbar's Undo and Redo keep working after it goes.
 */
export function ChangeToast() {
  const last = useFamily((s) => s.lastChange);
  const canUndo = useFamily((s) => s.history.length > 0);
  const canRedo = useFamily((s) => s.future.length > 0);
  const { undo, redo, dismissChange } = useFamily.getState();
  useEffect(() => {
    if (!last) return;
    const t = setTimeout(dismissChange, 12_000);
    return () => clearTimeout(t);
  }, [last, dismissChange]);
  const reverse = last?.state === "undone" ? (canRedo ? "redo" : null) : canUndo ? "undo" : null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4 print:hidden"
    >
      {last ? (
        <div
          key={last.seq}
          className="glass pointer-events-auto flex max-w-lg items-center gap-3 rounded-2xl border border-border px-4 py-3 text-sm shadow-lg"
          data-testid="change-toast"
        >
          <span>
            {VERB[last.state]}
            {last.label}.
          </span>
          {reverse ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={reverse === "undo" ? undo : redo}
            >
              {reverse === "undo" ? (
                <Undo2 className="size-4" aria-hidden="true" />
              ) : (
                <Redo2 className="size-4" aria-hidden="true" />
              )}
              {reverse === "undo" ? "Undo" : "Redo"}
            </Button>
          ) : null}
          <button
            type="button"
            aria-label="Dismiss"
            className="inline-flex size-6 items-center justify-center rounded text-muted-foreground hover:text-foreground"
            onClick={dismissChange}
          >
            <X aria-hidden className="size-4" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
