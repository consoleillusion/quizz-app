// /robots.txt: crawl everything but the JSON views and the login and sign-up links every page carries; list the sitemap.
import type { APIRoute } from "astro"
import { CDN_CACHE } from "../lib/http.ts"

export const GET: APIRoute = ({ site, url }) =>
  new Response(
    [
      "User-agent: *",
      "Disallow: /*?format=json",
      "Disallow: /exam/*/questions",
      "Disallow: /session?",
      "Disallow: /user?",
      "",
      `Sitemap: ${new URL("/sitemap.xml", site ?? url).href}`,
      "",
    ].join("\n"),
    { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": CDN_CACHE } })
