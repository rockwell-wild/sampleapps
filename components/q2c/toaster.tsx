"use client";

import { useEffect } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToasts } from "@/lib/q2c/toasts";

/** Live region for short confirmations. Each one stays for 12 seconds, long enough to reach Undo by keyboard. */
export function Toaster() {
  const { toasts, dismiss } = useToasts();
  useEffect(() => {
    const timers = toasts.map((t) => setTimeout(() => dismiss(t.id), 12_000));
    return () => timers.forEach(clearTimeout);
  }, [toasts, dismiss]);
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex flex-col items-center gap-2 px-4"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className="glass pointer-events-auto flex max-w-md items-center gap-3 rounded-2xl border border-border px-4 py-3 text-sm shadow-lg"
          data-testid="toast"
        >
          <span>{t.message}</span>
          {t.action ? (
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                dismiss(t.id);
                await t.action!.run();
              }}
            >
              {t.action.label}
            </Button>
          ) : null}
          <button
            type="button"
            aria-label="Dismiss"
            className="rounded p-1 text-muted-foreground hover:text-foreground"
            onClick={() => dismiss(t.id)}
          >
            <X aria-hidden className="size-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
