"use client";

import { Button } from "@/components/ui/button";

/**
 * The loading and error states every list page shares: a page never sits blank while its records
 * load, and a failed load can be retried in place.
 */
export function ListStatus({
  loading,
  error,
  noun,
  onRetry,
}: {
  loading: boolean;
  error: string | null;
  /** What is loading, for the message: "orders", "the recycle bin". */
  noun: string;
  onRetry: () => void;
}) {
  if (error)
    return (
      <div role="alert" className="mt-4 flex flex-wrap items-center gap-3" data-testid="list-error">
        <p className="text-danger">{error}</p>
        <Button size="sm" variant="outline" onClick={onRetry}>
          Retry
        </Button>
      </div>
    );
  if (loading)
    return (
      <p role="status" className="mt-4 text-muted-foreground" data-testid="list-loading">
        Loading {noun}…
      </p>
    );
  return null;
}
