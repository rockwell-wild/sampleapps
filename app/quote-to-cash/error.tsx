"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";

/**
 * A render error in a Quote-to-Cash page: the shell (navigation, Run as, assistant) stays, the page
 * says what happened and offers Retry. Nothing about the error is shown or logged beyond its digest.
 */
export default function QtcError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <div role="alert">
      <h1
        ref={heading}
        tabIndex={-1}
        className="text-2xl font-semibold tracking-tight outline-none"
      >
        This page could not be shown
      </h1>
      <p className="mt-2 text-muted-foreground">
        Something went wrong while showing it. Your data is unchanged.
        {error.digest ? ` Reference ${error.digest}.` : null}
      </p>
      <p className="mt-4 flex flex-wrap items-center gap-4">
        <Button onClick={reset}>Retry</Button>
        <Link className="text-link underline" href="/quote-to-cash">
          Overview
        </Link>
      </p>
    </div>
  );
}
