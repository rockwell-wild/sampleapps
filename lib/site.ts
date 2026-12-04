/**
 * Where the site lives, for absolute URLs in share metadata, robots.txt and the sitemap.
 * VERCEL_PROJECT_PRODUCTION_URL is the production domain without a scheme (the custom domain once there
 * is one, sampleapps.vercel.app until then), so moving to a custom domain needs no code change.
 */
export const SITE_NAME = "Sample Apps";
export const SITE_DESCRIPTION =
  "Working sample apps for a solutions engineering portfolio: quote-to-cash and a privacy-first family tree. All data is fictional.";

export function siteUrl(env: Record<string, string | undefined> = process.env): URL {
  const host = env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (!host) return new URL("http://localhost:3000");
  return new URL(/^https?:\/\//.test(host) ? host : `https://${host}`);
}

/** Share metadata for a page. A child's openGraph replaces its parent's wholesale, so each page repeats it. */
export function shareMeta(page: { title: string; description: string; path: string }) {
  return {
    description: page.description,
    alternates: { canonical: page.path },
    openGraph: {
      type: "website" as const,
      siteName: SITE_NAME,
      title: page.title,
      description: page.description,
      url: page.path,
    },
    twitter: {
      card: "summary_large_image" as const,
      title: page.title,
      description: page.description,
    },
  };
}
