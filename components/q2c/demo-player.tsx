"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Pause, Play, SkipForward, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useDemo } from "@/lib/q2c/demo";
import { DEMO_STEPS } from "@/lib/q2c/demo-steps";

/**
 * Narrated, skippable playthrough of the golden path. Each step does its real work through the API,
 * navigates, and shows a caption with Pause, Skip and Stop. Escape stops it. Nothing signs, approves
 * or discounts on its own.
 */
export function DemoPlayer() {
  const router = useRouter();
  const pathname = usePathname();
  const d = useDemo();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const entered = useRef<number | null>(null);

  useEffect(() => d.hydrate(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const last = DEMO_STEPS.length - 1;
  const step = DEMO_STEPS[Math.min(d.step, last)]!;

  // Run the step's work once when it becomes current.
  useEffect(() => {
    if (!d.hydrated || !d.running || entered.current === d.step) return;
    entered.current = d.step;
    let cancelled = false;
    setBusy(true);
    setReady(false);
    setError(null);
    step
      .run(d.ids)
      .then(({ href, ids, focus }) => {
        if (cancelled) return;
        if (ids) useDemo.getState().goto(d.step, ids);
        router.push(href);
        setReady(true);
        if (focus)
          window.setTimeout(
            () =>
              document
                .querySelector(focus)
                ?.scrollIntoView({ block: "center", behavior: "smooth" }),
            900,
          );
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "This step failed");
      })
      .finally(() => !cancelled && setBusy(false));
    return () => {
      cancelled = true;
      entered.current = null;
    };
  }, [d.hydrated, d.running, d.step]); // eslint-disable-line react-hooks/exhaustive-deps

  // Move on after the step's dwell time, unless paused or something went wrong.
  useEffect(() => {
    if (!d.running || d.paused || !ready || error || d.step >= last) return;
    const t = window.setTimeout(() => useDemo.getState().goto(d.step + 1), step.seconds * 1000);
    return () => window.clearTimeout(t);
  }, [d.running, d.paused, d.step, ready, error, last, step.seconds]);

  useEffect(() => {
    if (!d.running) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && useDemo.getState().stop();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [d.running]);

  if (!d.hydrated || !d.running) return null;
  const done = d.step >= last && ready;
  return (
    <aside
      aria-label="Guided demo"
      data-testid="demo-player"
      data-step={step.id}
      className="fixed inset-x-3 bottom-3 z-50 mx-auto grid max-w-2xl gap-2 rounded-xl border border-border bg-card p-4 shadow-lg print:hidden sm:bottom-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs text-muted-foreground" data-testid="demo-count">
            Step {d.step + 1} of {DEMO_STEPS.length}
            {pathname.includes("/proposal") ? " · customer view" : ""}
          </p>
          <h2 className="text-base font-semibold">{step.title}</h2>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => useDemo.getState().stop()}
          aria-label="Stop the demo"
        >
          <X aria-hidden className="size-4" /> Stop
        </Button>
      </div>
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {step.body}
      </p>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {done ? (
          <p className="text-sm font-medium" data-testid="demo-done">
            That is the path. Review, sign and amend are yours to try.
          </p>
        ) : (
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => useDemo.getState().setPaused(!d.paused)}
              disabled={busy}
            >
              {d.paused ? (
                <Play aria-hidden className="size-4" />
              ) : (
                <Pause aria-hidden className="size-4" />
              )}
              {d.paused ? "Resume" : "Pause"}
            </Button>
            <Button
              size="sm"
              onClick={() => useDemo.getState().goto(d.step + 1)}
              disabled={busy || d.step >= last}
              data-testid="demo-skip"
            >
              <SkipForward aria-hidden className="size-4" /> Next step
            </Button>
          </>
        )}
        <span className="ml-auto text-xs text-muted-foreground">Esc stops the demo</span>
      </div>
    </aside>
  );
}
