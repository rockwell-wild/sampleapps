"use client";

import { useEffect, useId, useRef } from "react";
import { cn } from "@/lib/utils";

/** Accessible modal built on the native <dialog>: focus is trapped, Escape closes, focus returns to the opener. */
export function Dialog({
  open,
  onClose,
  title,
  children,
  className,
  panelClassName,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  className?: string;
  panelClassName?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  // A parent that unmounts the dialog while it is open (instead of setting open to false) must not
  // leave a closed-over modal behind: close it so the page stops being inert.
  useEffect(() => {
    const d = ref.current;
    return () => {
      if (d?.open) d.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      // Escape fires "cancel" and then "close", so listening to close alone calls onClose once.
      // The browser fires "close" a task after close(); if the dialog was opened again in between
      // (a quick second click), that event belongs to the old dialog and must not shut the new one.
      onClose={() => {
        if (!ref.current?.open) onClose();
      }}
      className={cn(
        "m-auto w-[min(92vw,34rem)] rounded-lg border border-border bg-card p-0 text-foreground backdrop:bg-black/50",
        className,
      )}
    >
      {open ? (
        <div className={cn("flex max-h-[85vh] flex-col gap-4 overflow-auto p-5", panelClassName)}>
          <h2 id={titleId} className="text-lg font-semibold">
            {title}
          </h2>
          {children}
        </div>
      ) : null}
    </dialog>
  );
}
