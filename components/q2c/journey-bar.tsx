"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { useGuideProps } from "@/components/q2c/guide-cue";
import { stageNext, type OrderStage } from "@/lib/orders/stage";
import { useGuide } from "@/lib/q2c/guide";
import { useSettings } from "@/lib/q2c/settings";
import { cn } from "@/lib/utils";

/** Account, then the order exists from the start (as a proposal), then configure, price, document. */
const STEPS = [
  { label: "Account", href: "/quote-to-cash/accounts" },
  { label: "Order", href: "/quote-to-cash/orders" },
  { label: "Configure", href: "/quote-to-cash/catalog" },
  { label: "Price", href: "/quote-to-cash/orders" },
  { label: "Document", href: "/quote-to-cash/orders" },
  { label: "Approve and sign", href: "/quote-to-cash/contracts" },
  { label: "Amend", href: "/quote-to-cash/amendments" },
] as const;

const HINT = [
  "Pick an account, then start its order.",
  "Open an order, or start one from an account.",
  "Configure products, then return to the order for pricing.",
  "Check prices and margin, then generate the document.",
  "Choose a proposal or a contract.",
  "Send for approval if required, then review and sign.",
  "Edit with tracked changes, send for review, then sign.",
];

export function stepIndex(pathname: string, stage: OrderStage | null): number {
  if (pathname.startsWith("/quote-to-cash/assets") || pathname.startsWith("/quote-to-cash/amend"))
    return 6;
  if (pathname.startsWith("/quote-to-cash/contracts")) return 5;
  if (pathname.startsWith("/quote-to-cash/catalog")) return 2;
  if (pathname.startsWith("/quote-to-cash/accounts")) return 0;
  if (pathname.startsWith("/quote-to-cash/orders")) {
    if (/^\/quote-to-cash\/orders\/[^/]+/.test(pathname)) {
      if (stage === "proposal") return 1;
      if (stage === "pricing" || stage === "approval") return 3;
      if (stage) return 4;
    }
    return 1;
  }
  return -1;
}

/** Where you are in the quote-to-cash flow, with one obvious next action. */
export function JourneyBar() {
  const pathname = usePathname();
  const { orderId, orderNumber, stage } = useGuide();
  const { guidedPath } = useSettings();
  const i = stepIndex(pathname, stage);
  const inCatalogForOrder = i === 2 && !!orderId;
  const cta = useGuideProps(true);
  if (i < 0) return null;

  const onOrderPage = /^\/quote-to-cash\/orders\/[^/]+/.test(pathname);
  const hint = onOrderPage && stage ? stageNext(stage) : HINT[i];
  let next: { label: string; href: string } | null = null;
  if (inCatalogForOrder && orderId)
    next = {
      label: `Back to ${orderNumber} for pricing`,
      href: `/quote-to-cash/orders/${orderId}`,
    };
  else if (i === 2) next = { label: "Review your orders", href: "/quote-to-cash/orders" };
  else if (onOrderPage && stage === "proposal" && orderId)
    next = { label: "Choose products", href: `/quote-to-cash/catalog?order=${orderId}` };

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
              href={s.href}
              aria-current={n === i ? "step" : undefined}
              className={cn(
                "rounded-full px-3 py-1",
                n === i
                  ? "bg-primary font-semibold text-primary-foreground"
                  : n < i
                    ? "text-foreground underline underline-offset-4"
                    : n === i + 1 && guidedPath
                      ? "font-medium text-foreground underline underline-offset-4"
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
      <div className="flex flex-wrap items-center gap-3">
        <p className="hidden text-sm text-muted-foreground 2xl:block" data-testid="journey-hint">
          {hint}
        </p>
        {next ? (
          <Link href={next.href} className={buttonVariants({ size: "sm" })} {...cta}>
            {next.label} <ArrowRight aria-hidden className="size-4" />
          </Link>
        ) : null}
      </div>
    </nav>
  );
}
