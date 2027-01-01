/**
 * Exam objectives, such as `cisco:300-435:3.2`, for the objective pages, the
 * exam pages' list of them and the sitemap. They aren't in the catalogue, so
 * the home page doesn't wait for them: a page reads one exam's objectives, or
 * the sitemap all of them, and keeps them for {@link FRESH_MS}. Server-only.
 *
 * @module
 */
import { type CatalogueTag, FRESH_MS, readAll, type Reader } from "./catalogue.ts"
import { withRendering } from "./catalog.ts"
import { api } from "./srs.ts"
import { number } from "./tags.ts"

/** An objective tag with how many questions it has and their ids. */
export type Objective = CatalogueTag & { questions: number, question_ids: string[] }

const FIELDS = "fields[tag]=type,name,description,questions&sort=id"
const kept = new Map<string, { at: number, value: Promise<Objective[]> }>()

/** The objectives at a path of the API, read again once older than {@link FRESH_MS}; a failed read isn't kept. */
const read = (path: string, visitor?: Request) => {
  const hit = kept.get(path)
  if (hit && Date.now() - hit.at < FRESH_MS) return hit.value
  const reader: Reader = p => api(p, visitor)
  const value = readAll(path, reader).then(tags => tags.map(t => ({
    id: t.id,
    type: "objective",
    name: String(t.attributes.name ?? ""),
    description: String(t.attributes.description ?? ""),
    questions: t.relationships?.questions?.data?.length ?? 0,
    question_ids: (t.relationships?.questions?.data ?? []).map(q => q.id),
  })))
  kept.set(path, { at: Date.now(), value })
  value.catch(() => { if (kept.get(path)?.value === value) kept.delete(path) })
  return value
}

/** The objectives of one exam that have questions, in blueprint order. */
export const objectivesOf = (all: Objective[], examName: string) =>
  all
    .filter(o => o.questions > 0 && o.name.startsWith(`${examName}:`))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))

/** Every objective, for the sitemap: about 18 requests. */
export const allObjectives = (visitor?: Request) => read(`/tag?filter[type]=objective&${FIELDS}`, visitor)

/** One exam's objectives with questions, in blueprint order: one request for most exams. */
export const examObjectives = async (examName: string, visitor?: Request) =>
  objectivesOf(await read(`/tag?filter[type]=objective&filter[name][starts]=${encodeURIComponent(`${examName}:`)}&${FIELDS}`, visitor), examName)

/** Objective 3.2 belongs to domain 3.0. */
const major = (tag: { name: string }) => number(tag as CatalogueTag).split(".")[0]

/** Each domain with its objectives; a domain without any is left out. */
export const byDomain = <D extends { name: string }>(domains: D[], objectives: Objective[]) =>
  domains
    .map(domain => ({ ...domain, objectives: objectives.filter(o => major(o) === major(domain)) }))
    .filter(d => d.objectives.length)

/** The domain an objective belongs to. */
export const domainOf = <D extends { name: string }>(domains: D[], objective: Objective) =>
  domains.find(d => major(d) === major(objective))

/** Every question of an objective, in the shape the quiz player takes, with HTML for each Markdown field. */
export const objectiveQuestions = async (objective: { id: string }, visitor?: Request) => {
  const reader: Reader = path => api(path, visitor)
  const rows = await readAll(
    `/question?filter[tags.id]=${objective.id}&fields[question]=text,exhibit,explanation,links,body&sort=id`, reader)
  return rows.map(q => {
    const { body: { type, ...body } = {}, ...common } = q.attributes
    return withRendering({ ...common, ...body, type, id: q.id })
  })
}

const escapeHtml = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")

/** The correct answer of a rendered question as HTML lines, one per option, pair, step, gap or accepted value. */
export const answerLines = (q: any): string[] => {
  switch (q.type) {
    case "multichoice":
    case "multiselect":
      return q.options.flatMap((o: { points: number }, i: number) => (o.points > 0 ? [q.html.options[i]] : []))
    case "match":
      return q.answer.map((r: number, p: number) => `${q.html.prompts[p]} → ${q.html.responses[r]}`)
    case "order":
      return q.answer.map((i: number) => q.html.items[i])
    case "slotfill":
      return q.gaps.map((g: { accepted_tokens: string[] }, i: number) =>
        `⟦${i + 1}⟧ ${g.accepted_tokens.map(t => `<code>${escapeHtml(t)}</code>`).join(" or ")}`)
    case "open":
      return [q.answers.map(escapeHtml).join(" or ")]
    default:
      return []
  }
}
