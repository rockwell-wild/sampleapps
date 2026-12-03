import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Shared anatomy for record pages: a header (title, status, context, actions), an optional
 * strip of key figures, then the working area beside a right rail of summary, related and
 * activity panels. The rail stacks below the main column on narrow screens.
 */
export function RecordHeader({
  title,
  status,
  meta,
  actions,
}: {
  title: ReactNode;
  status?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {status}
        </div>
        {meta ? <p className="mt-1 text-sm text-muted-foreground">{meta}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export function KeyFigures({
  items,
  className,
}: {
  items: Array<{ label: string; value: ReactNode }>;
  className?: string;
}) {
  return (
    <dl
      data-testid="key-figures"
      className={cn(
        "mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-border bg-border sm:grid-cols-4",
        className,
      )}
    >
      {items.map((i) => (
        <div key={i.label} className="bg-card px-4 py-3">
          <dt className="text-xs text-muted-foreground">{i.label}</dt>
          <dd className="mt-0.5 truncate text-base font-semibold tabular-nums">{i.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function RecordLayout({ main, rail }: { main: ReactNode; rail: ReactNode }) {
  return (
    <div className="mt-6 grid min-w-0 gap-8 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_21rem]">
      <div className="min-w-0 grid-cols-[minmax(0,1fr)]">{main}</div>
      <aside
        aria-label="Summary and related records"
        tabIndex={0}
        className="grid min-w-0 content-start gap-6 lg:sticky lg:top-16 lg:max-h-[calc(100vh-5rem)] lg:self-start lg:overflow-y-auto lg:pb-2"
      >
        {rail}
      </aside>
    </div>
  );
}
