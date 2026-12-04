import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site";

/** The public entry pages. Records inside Quote-to-Cash belong to a visitor's own session, so they are not listed. */
const PATHS = ["/", "/tour", "/quote-to-cash", "/family-tree"];

export default function sitemap(): MetadataRoute.Sitemap {
  return PATHS.map((p) => ({ url: new URL(p, siteUrl()).toString() }));
}
