import { describe, expect, it } from "vitest";
import { shareMeta, siteUrl } from "@/lib/site";

describe("siteUrl", () => {
  it("falls back to localhost when there is no production URL", () => {
    expect(siteUrl({}).origin).toBe("http://localhost:3000");
    expect(siteUrl({ VERCEL_PROJECT_PRODUCTION_URL: "  " }).origin).toBe("http://localhost:3000");
  });
  it("uses the production host Vercel provides (no scheme) over https", () => {
    expect(siteUrl({ VERCEL_PROJECT_PRODUCTION_URL: "sampleapps.vercel.app" }).toString()).toBe(
      "https://sampleapps.vercel.app/",
    );
  });
  it("moves to a custom domain with no code change, with or without a scheme", () => {
    expect(siteUrl({ VERCEL_PROJECT_PRODUCTION_URL: "apps.example.com" }).origin).toBe(
      "https://apps.example.com",
    );
    expect(siteUrl({ VERCEL_PROJECT_PRODUCTION_URL: "https://apps.example.com" }).origin).toBe(
      "https://apps.example.com",
    );
  });
});

describe("shareMeta", () => {
  it("gives Open Graph and Twitter the same title and description, with a relative canonical path", () => {
    const m = shareMeta({ title: "T", description: "D", path: "/tour" });
    expect(m.openGraph).toMatchObject({
      title: "T",
      description: "D",
      url: "/tour",
      type: "website",
    });
    expect(m.twitter).toMatchObject({ card: "summary_large_image", title: "T", description: "D" });
    expect(m.alternates.canonical).toBe("/tour");
  });
});
