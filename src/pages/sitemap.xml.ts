// /sitemap.xml: the home page, each vendor's exams, each exam and each of its objectives.
import type { APIRoute } from "astro"
import { listExams } from "../lib/exams.ts"
import { CDN_CACHE } from "../lib/http.ts"
import { allObjectives, objectivesOf } from "../lib/objectives.ts"
import { number } from "../lib/tags.ts"

const escapeXml = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")

export const GET: APIRoute = async ({ site, url, request }) => {
  const [exams, objectives] = await Promise.all([listExams(request), allObjectives(request)])
  const paths = [
    "/",
    ...new Set(exams.map(e => `/?vendor=${encodeURIComponent(e.vendor)}`)),
    ...exams.flatMap(e => [e.url, ...objectivesOf(objectives, e.name).map(o => `${e.url}/${number(o)}`)]),
  ]
  const body = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`,
    ...paths.map(p => `<url><loc>${escapeXml(new URL(p, site ?? url).href)}</loc></url>`),
    `</urlset>`,
    "",
  ].join("\n")
  return new Response(body, { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": CDN_CACHE } })
}
