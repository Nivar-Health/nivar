import type { MetadataRoute } from "next";
import { SITE } from "@/lib/site-facts";

const origin = (process.env.NEXT_PUBLIC_SITE_URL || SITE.url).replace(/\/+$/, "");

/** Public indexable pages for search engines. */
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${origin}/`, changeFrequency: "weekly", priority: 1 },
    { url: `${origin}/health-guide`, changeFrequency: "monthly", priority: 0.7 },
  ];
}
