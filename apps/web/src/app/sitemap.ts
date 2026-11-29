import type { MetadataRoute } from "next";
import { SITE } from "@/lib/site-facts";

const origin = (process.env.NEXT_PUBLIC_SITE_URL || SITE.url).replace(/\/+$/, "");

/** Public indexable pages for search engines. */
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${origin}/`, changeFrequency: "weekly", priority: 1 },
    { url: `${origin}/health-guide`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${origin}/terms`, changeFrequency: "monthly", priority: 0.4 },
    { url: `${origin}/privacy`, changeFrequency: "monthly", priority: 0.4 },
  ];
}
