"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { TOURS, totalSeconds, type TourDef } from "@/lib/about/tour";
import { cn } from "@/lib/utils";

export function TourStepper() {
  const [tourId, setTourId] = useState<TourDef["id"]>("q2c");
  const [index, setIndex] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const tour = TOURS.find((t) => t.id === tourId)!;
  const step = tour.steps[index]!;
  const last = index === tour.steps.length - 1;
  const go = (i: number) => {
    setIndex(i);
    // Move focus to the new step heading so keyboard and screen reader users land on it.
    requestAnimationFrame(() => heading.current?.focus());
  };
  return (
    <div className="flex flex-col gap-6">
      <div role="group" aria-label="Choose a tour" className="flex flex-wrap gap-2">
        {TOURS.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={t.id === tourId}
            onClick={() => (setTourId(t.id), setIndex(0))}
            className={cn(
              "h-10 rounded-md border border-border px-4 text-sm",
              t.id === tourId ? "bg-primary text-primary-foreground" : "bg-card hover:bg-muted",
            )}
          >
            {t.title}
          </button>
        ))}
      </div>
      <p className="text-sm text-muted-foreground">
        About {Math.round(totalSeconds(tour) / 60)} minute{totalSeconds(tour) >= 90 ? "s" : ""} if
        you follow every step. Each step opens the real app; come back here with the browser back
        button or the link in the page.
      </p>
      <ol aria-label="Steps" className="flex flex-wrap gap-2">
        {tour.steps.map((s, i) => (
          <li key={s.id}>
            <button
              type="button"
              onClick={() => go(i)}
              aria-current={i === index ? "step" : undefined}
              className={cn(
                "flex h-9 items-center gap-1.5 rounded-full border border-border px-3 text-sm",
                i === index ? "bg-primary text-primary-foreground" : "bg-card hover:bg-muted",
              )}
            >
              {i < index ? <Check aria-hidden className="size-3.5" /> : null}
              <span className="sr-only">Step </span>
              {i + 1}
              <span className="sr-only">: {s.title}</span>
            </button>
          </li>
        ))}
      </ol>
      <section
        aria-live="polite"
        className="rounded-lg border border-border bg-card p-5"
        data-testid="tour-step"
      >
        <p className="text-sm text-muted-foreground">
          Step {index + 1} of {tour.steps.length}
        </p>
        <h2 ref={heading} tabIndex={-1} className="mt-1 text-xl font-semibold outline-none">
          {step.title}
        </h2>
        <p className="mt-3 max-w-2xl">{step.body}</p>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <Link href={step.href} className={cn(buttonVariants())}>
            {step.cta} <ArrowRight aria-hidden className="size-4" />
          </Link>
          <Button
            type="button"
            variant="outline"
            disabled={index === 0}
            onClick={() => go(index - 1)}
          >
            <ArrowLeft aria-hidden className="size-4" /> Previous
          </Button>
          <Button type="button" variant="outline" disabled={last} onClick={() => go(index + 1)}>
            Next <ArrowRight aria-hidden className="size-4" />
          </Button>
        </div>
      </section>
    </div>
  );
}
