"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const STEPS = [
  { label: "Account", base: "/quote-to-cash/account" },
  { label: "Catalog", base: "/quote-to-cash/catalog" },
  { label: "Order", base: "/quote-to-cash/orders" },
  { label: "Contract and sign", base: "/quote-to-cash/contracts" },
  { label: "Amend", base: "/quote-to-cash/amendments" },
] as const;

const NEXT: Array<{ hint: string; label: string; href: string } | null> = [
  {
    hint: "Pick or create an account, then choose what to sell.",
    label: "Browse the catalog",
    href: "/quote-to-cash/catalog",
  },
  {
    hint: "Open a product, configure it, then add it to an order.",
    label: "Review your orders",
    href: "/quote-to-cash/orders",
  },
  {
    hint: "Check the lines and prices, then generate the contract.",
    label: "Go to contracts",
    href: "/quote-to-cash/contracts",
  },
  {
    hint: "Edit with tracked changes, send for review, then sign.",
    label: "Amend a signed contract",
    href: "/quote-to-cash/amendments",
  },
  null,
];

function stepIndex(pathname: string): number {
  if (pathname.startsWith("/quote-to-cash/assets")) return 4;
  return STEPS.findIndex((s) => pathname === s.base || pathname.startsWith(`${s.base}/`));
}

/** Where you are in the quote-to-cash flow, with one obvious next action. */
export function JourneyBar() {
  const pathname = usePathname();
  const i = stepIndex(pathname);
  if (i < 0) return null;
  const next = NEXT[i] ?? null;
  return (
    <nav
      aria-label="Flow progress"
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border bg-muted/40 px-6 py-2"
      data-testid="journey-bar"
    >
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        {STEPS.map((s, n) => (
          <li key={s.label} className="flex items-center gap-2">
            <Link
              href={s.base}
              aria-current={n === i ? "step" : undefined}
              className={cn(
                "rounded-full px-3 py-1",
                n === i
                  ? "bg-primary font-semibold text-primary-foreground"
                  : n < i
                    ? "text-foreground underline underline-offset-4"
                    : "text-muted-foreground hover:underline",
              )}
            >
              <span className="mr-1.5">{n + 1}.</span>
              {s.label}
            </Link>
            {n < STEPS.length - 1 ? (
              <span aria-hidden className="text-muted-foreground">
                ›
              </span>
            ) : null}
          </li>
        ))}
      </ol>
      {next ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="block text-sm text-muted-foreground lg:hidden 2xl:block">{next.hint}</p>
          <Link href={next.href} className={buttonVariants({ size: "sm" })}>
            {next.label} <ArrowRight aria-hidden className="size-4" />
          </Link>
        </div>
      ) : (
        <p className="hidden text-sm text-muted-foreground 2xl:block">
          That is the whole flow. Try the assistant or open the API panel to see the calls behind
          each step.
        </p>
      )}
    </nav>
  );
}
