import { StatusChip } from "@/components/ui/status-chip";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import type { ChatCard } from "@/lib/chat/types";

/** A record shown inline in the chat, with an Open link. */
export function RecordCard({ card }: { card: ChatCard }) {
  return (
    <article
      className="rounded-lg border border-border bg-card p-3 text-sm"
      data-testid="chat-card"
      data-kind={card.kind}
      aria-label={`${card.kind}: ${card.title}`}
    >
      <header className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">{card.title}</h3>
        {card.status ? (
          <StatusChip
            status={card.status.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())}
          />
        ) : null}
      </header>
      {card.subtitle ? <p className="text-xs text-muted-foreground">{card.subtitle}</p> : null}
      {card.facts?.length ? (
        <ul className="mt-1.5 grid gap-0.5 text-xs">
          {card.facts.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      ) : null}
      {card.redline ? (
        <div
          className="mt-2 rounded-md border border-border bg-muted p-2 text-xs"
          data-testid="chat-redline"
        >
          <p className="mb-1 font-semibold">Proposed edit (tracked change)</p>
          <p>
            <del className="text-danger line-through">
              <span className="sr-only">[deleted: </span>
              {card.redline.before}
              <span className="sr-only">]</span>
            </del>{" "}
            <ins className="text-success underline">
              <span className="sr-only">[inserted: </span>
              {card.redline.after || "(nothing)"}
              <span className="sr-only">]</span>
            </ins>
          </p>
          <p className="mt-1 text-muted-foreground">Accept or reject it in the contract editor.</p>
        </div>
      ) : null}
      {card.href ? (
        <Link
          href={card.href}
          className="mt-2 inline-flex items-center gap-1 text-link underline underline-offset-2"
        >
          Open {card.title}
          <ArrowUpRight aria-hidden className="size-3.5" />
        </Link>
      ) : null}
    </article>
  );
}
