import { SELLER } from "@/lib/q2c/seller";
import { cn } from "@/lib/utils";

export interface LetterheadFact {
  label: string;
  value: string;
}

/**
 * The header shared by the quote, the proposal and the contract: the seller's mark and address on
 * the left, the document type and its reference facts on the right, over an accent rule.
 */
export function Letterhead({
  kind,
  facts,
  className,
}: {
  /** The document type, shown as the title ("Quote", "Proposal", "Agreement"). */
  kind: string;
  facts: LetterheadFact[];
  className?: string;
}) {
  return (
    <header
      data-testid="letterhead"
      className={cn(
        "flex flex-wrap items-start justify-between gap-6 border-b border-border pb-6",
        className,
      )}
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="grid size-11 shrink-0 place-items-center rounded-lg bg-primary text-sm font-bold tracking-wide text-primary-foreground print:border print:border-black print:bg-transparent print:text-black"
        >
          {SELLER.mark}
        </span>
        <div className="text-sm leading-snug">
          <p className="text-base font-semibold">{SELLER.name}</p>
          {SELLER.lines.map((l) => (
            <p key={l} className="text-muted-foreground">
              {l}
            </p>
          ))}
          <p className="text-muted-foreground">{SELLER.email}</p>
        </div>
      </div>
      <div className="text-right">
        <p className="text-2xl font-semibold tracking-tight">{kind}</p>
        <dl className="mt-2 grid grid-cols-[auto_auto] justify-end gap-x-4 gap-y-0.5 text-sm">
          {facts.map((f) => (
            <div key={f.label} className="contents">
              <dt className="text-muted-foreground">{f.label}</dt>
              <dd className="font-medium tabular-nums">{f.value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </header>
  );
}

/** A small uppercase label over a block of a document ("Prepared for", "Billing contact"). */
export function DocLabel({ children, id }: { children: React.ReactNode; id?: string }) {
  return (
    <h2 id={id} className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
      {children}
    </h2>
  );
}

/** Long date for documents: "Oct 11, 2025". Input is an ISO date or timestamp; read as UTC. */
export function docDate(iso: string): string {
  return new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function addDaysIso(iso: string, days: number): string {
  const d = new Date(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
