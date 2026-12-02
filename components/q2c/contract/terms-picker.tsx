"use client";

import { useId, useState } from "react";
import { ChevronDown, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { OPTIONAL_TERMS, recommendedTermIds } from "@/lib/contracts/optional-terms";
import type { Order } from "@/lib/orders/types";
import { cn } from "@/lib/utils";

/** Multi-select picklist of optional clauses to include in the generated contract. */
export function TermsPicker({
  order,
  value,
  onChange,
}: {
  order: Pick<Order, "lines">;
  value: string[];
  onChange: (v: string[]) => void;
}) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const recommended = recommendedTermIds(order);
  const toggle = (id: string) =>
    onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <div className="rounded-lg border border-border bg-card" data-testid="terms-picker">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={`${uid}-panel`}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-3 p-3 text-left"
      >
        <span>
          <span className="block text-sm font-semibold">Optional contract terms</span>
          <span className="block text-sm text-muted-foreground" data-testid="terms-count">
            {value.length ? `${value.length} selected` : "None selected. Standard terms only."}
          </span>
        </span>
        <ChevronDown
          aria-hidden
          className={cn("size-4 transition-transform", open && "rotate-180")}
        />
      </button>
      {value.length && !open ? (
        <ul className="flex flex-wrap gap-1.5 px-3 pb-3" aria-label="Selected terms">
          {value.map((id) => (
            <li key={id}>
              <Badge>{OPTIONAL_TERMS.find((t) => t.id === id)?.title}</Badge>
            </li>
          ))}
        </ul>
      ) : null}
      <div id={`${uid}-panel`} hidden={!open} className="border-t border-border p-3">
        <div className="mb-3 flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onChange(recommended)}
            disabled={!recommended.length}
          >
            <Sparkles aria-hidden className="size-4" /> Select recommended
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onChange([])}
            disabled={!value.length}
          >
            Clear
          </Button>
        </div>
        <fieldset>
          <legend className="sr-only">Choose optional terms to include</legend>
          <ul className="grid gap-2">
            {OPTIONAL_TERMS.map((t) => {
              const checked = value.includes(t.id);
              return (
                <li key={t.id}>
                  <label
                    className={cn(
                      "flex cursor-pointer items-start gap-3 rounded-md border p-2.5",
                      checked ? "border-primary bg-muted" : "border-border hover:bg-muted",
                    )}
                  >
                    <input
                      type="checkbox"
                      className="mt-1 size-4 accent-[var(--primary)]"
                      checked={checked}
                      onChange={() => toggle(t.id)}
                    />
                    <span>
                      <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                        {t.title}
                        {recommended.includes(t.id) ? (
                          <Badge>Suggested for this order</Badge>
                        ) : null}
                      </span>
                      <span className="block text-sm text-muted-foreground">{t.summary}</span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </fieldset>
      </div>
    </div>
  );
}
