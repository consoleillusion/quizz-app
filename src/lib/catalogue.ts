/**
 * The catalogue: the vendor, exam and domain tags, and every question as the ids
 * of those of its tags, kept in memory. It is read from the tags alone, each with
 * the ids of its questions, so it takes about five requests whatever the size of
 * the bank, on any SRS version. The exam list, each exam's question index and the
 * dashboard's counts are all worked out from it, so those pages make no request
 * to SRS once it is loaded. Server-only.
 *
 * It is read again in the background once it is older than {@link FRESH_MS};
 * until then, and while that read runs, pages use the copy they have. New
 * questions therefore show up within a few minutes of being added.
 *
 * @module
 */
import { api } from "./srs.ts"

export type CatalogueTag = { id: string, type: string, name: string, description: string }

export type Catalogue = {
  /** The vendor, exam and domain tags by id. */
  tags: Map<string, CatalogueTag>
  /** Every question with an exam or domain tag, by id, as the ids of its exam and domain tags. */
  questions: Map<string, string[]>
  /** When it was read, in epoch milliseconds. */
  at: number
}

/** Rows asked for on each page: the most every SRS version allows. */
export const PAGE = 100
/** Most requests to SRS in flight at once: a larger burst through Tailscale Funnel has failed on Vercel. */
export const IN_FLIGHT = 6
/** How long a catalogue is used before it is read again in the background. */
export const FRESH_MS = 5 * 60_000

type Resource = { id: string, attributes: Record<string, any>, relationships?: { questions?: { data?: { id: string }[] } } }
type Collection = { data: Resource[], meta?: { page?: { pages?: number } } }

/**
 * Map items through an async function with at most `limit` calls in flight, in order. The exam list once fired one
 * request per exam at once, and a burst that size through Tailscale Funnel failed on Vercel and took the home page down.
 */
export const mapLimited = async <T, R>(items: T[], limit: number, each: (item: T) => Promise<R>) => {
  const results: R[] = new Array(items.length)
  let next = 0
  const worker = async () => { while (next < items.length) { const i = next++; results[i] = await each(items[i]) } }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

/** Reads one path of the SRS API; {@link api} unless a test gives another. */
export type Reader = (path: string) => Promise<Collection>

/** Every resource of a collection: the first page with its page count, then the rest, {@link IN_FLIGHT} at a time. */
export const readAll = async (path: string, read: Reader) => {
  const first = await read(`${path}&page[size]=${PAGE}&page[number]=1`)
  const pages = Array.from({ length: Math.max(0, (first.meta?.page?.pages ?? 1) - 1) }, (_, i) => i + 2)
  const rest = await mapLimited(pages, IN_FLIGHT, n => read(`${path}&page[size]=${PAGE}&page[number]=${n}&page[total]=false`))
  return [first, ...rest].flatMap(page => page.data)
}

/**
 * Read the catalogue from SRS: the vendor tags, then the exam and domain tags with the ids of their questions, from
 * which each question's tags follow. About five requests for 29,000 questions.
 */
export const readCatalogue = async (visitor?: Request, read: Reader = path => api<Collection>(path, visitor)): Promise<Catalogue> => {
  const [vendors, exams, domains] = await Promise.all([
    readAll("/tag?filter[type]=vendor&fields[tag]=type,name,description&sort=id", read),
    readAll("/tag?filter[type]=exam&fields[tag]=type,name,description,questions&sort=id", read),
    readAll("/tag?filter[type]=domain&fields[tag]=type,name,description,questions&sort=id", read),
  ])
  const tags = new Map<string, CatalogueTag>()
  const questions = new Map<string, string[]>()
  for (const t of [...vendors, ...exams, ...domains]) {
    tags.set(t.id, {
      id: t.id,
      type: String(t.attributes.type ?? ""),
      name: String(t.attributes.name ?? ""),
      description: String(t.attributes.description ?? ""),
    })
    for (const { id } of t.relationships?.questions?.data ?? []) {
      const list = questions.get(id)
      if (list) list.push(t.id)
      else questions.set(id, [t.id])
    }
  }
  return { tags, questions, at: Date.now() }
}

let current: Catalogue | undefined
let reading: Promise<Catalogue> | undefined

const refresh = (visitor?: Request) => {
  reading ??= readCatalogue(visitor)
    .then(read => (current = read))
    .finally(() => { reading = undefined })
  return reading
}

/**
 * The catalogue. A fresh copy is returned at once; an old one is returned at once too while a new one is read in the
 * background; with none yet, this waits for the first read. If a background read fails, the old copy stays in use.
 *
 * @param fresherThan - Read again first if the copy is older than this, in epoch milliseconds; used when a page asks
 *   for something the catalogue may not have yet, such as an exam added a minute ago.
 */
export const catalogue = async (visitor?: Request, fresherThan?: number) => {
  if (!current || (fresherThan !== undefined && current.at < fresherThan)) return refresh(visitor)
  if (Date.now() - current.at > FRESH_MS)
    refresh(visitor).catch(error => console.error("catalogue: reading it again failed; the old copy stays in use", error))
  return current
}

/** For tests: use this catalogue, or none. */
export const setCatalogue = (value: Catalogue | undefined) => { current = value }

/** The tags of a type, ordered by name with numbers in numeric order (2.10 after 2.9). */
export const tagsOfType = (c: Catalogue, type: string) =>
  [...c.tags.values()]
    .filter(t => t.type === type)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))

/** The domain tags under an exam, in blueprint order. */
export const domainsOf = (c: Catalogue, examName: string) =>
  tagsOfType(c, "domain").filter(d => d.name.startsWith(`${examName}:`))

/** How many questions carry each tag. */
export const tagCounts = (c: Catalogue) => {
  const counts = new Map<string, number>()
  for (const tags of c.questions.values()) for (const id of new Set(tags)) counts.set(id, (counts.get(id) ?? 0) + 1)
  return counts
}

const countsOf = new WeakMap<Catalogue, Map<string, number>>()
/** {@link tagCounts}, worked out once for each catalogue. */
export const countsFor = (c: Catalogue) => {
  let counts = countsOf.get(c)
  if (!counts) countsOf.set(c, (counts = tagCounts(c)))
  return counts
}

/**
 * Each question of an exam once, with the position of its first domain in `domains`. A question can carry more than
 * one domain tag of the same exam; it counts once. A question with no domain tag under the exam is left out.
 */
export const domainAssignments = (c: Catalogue, domains: { id: string }[]) => {
  const position = new Map(domains.map((d, i) => [d.id, i]))
  const first = new Map<string, number>()
  for (const [id, tags] of c.questions) {
    let best = Infinity
    for (const t of tags) {
      const p = position.get(t)
      if (p !== undefined && p < best) best = p
    }
    if (best !== Infinity) first.set(id, best)
  }
  return first
}
