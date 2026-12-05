import type { Metadata } from "next";
import { shareMeta, SITE_NAME } from "@/lib/site";
import { QtcShell } from "@/components/q2c/shell";

/**
 * Pages below this layout set a bare title ("Orders") and get "Orders | Quote-to-Cash | Sample Apps".
 * The overview page shares this layout's segment, so a template here does not reach it; it sets
 * "Overview | Quote-to-Cash" and the root template adds the site name.
 *
 * Canonical and og:url point at /quote-to-cash on purpose for every page that shows session data
 * (records, lists, admin): those URLs only mean something inside the visitor's own session, so a
 * shared or indexed link should land on the app's entry page. Pages whose content is the same for
 * everyone (the catalog) set their own canonical with `shareMeta`.
 */
export const metadata: Metadata = {
  title: { default: "Quote-to-Cash", template: `%s | Quote-to-Cash | ${SITE_NAME}` },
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
