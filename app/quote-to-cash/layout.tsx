import type { Metadata } from "next";
import { shareMeta } from "@/lib/site";
import { QtcShell } from "@/components/q2c/shell";

export const metadata: Metadata = {
  title: "Quote-to-Cash",
  ...shareMeta({
    title: "Quote-to-Cash",
    description:
      "Explainable pricing, contract redlines, click-to-sign and amendments, with a tool-calling assistant and a live API call panel. All data is fictional.",
    path: "/quote-to-cash",
  }),
};
// The Content-Security-Policy nonce is minted per request (proxy.ts), so these pages render per request.
export const dynamic = "force-dynamic";

export default function QuoteToCashLayout({ children }: { children: React.ReactNode }) {
  return <QtcShell>{children}</QtcShell>;
}
