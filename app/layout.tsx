import type { Metadata, Viewport } from "next";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { SiteFooter } from "@/components/site-footer";
import { SkipLink } from "@/components/skip-link";
import { THEME_BOOTSTRAP } from "@/lib/q2c/theme-bootstrap";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Sample Apps", template: "%s | Sample Apps" },
  description:
    "Working sample apps for a solutions engineering portfolio: quote-to-cash and a privacy-first family tree. All data is fictional.",
};

export const viewport: Viewport = {
  colorScheme: "light dark",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP }} />
      </head>
      <body className="flex min-h-full flex-col">
        <SkipLink />
        {children}
        <SiteFooter />
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
