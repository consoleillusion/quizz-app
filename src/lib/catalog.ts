/**
 * What pages need about questions beyond one exam: the dashboard's index of
 * the questions someone has answered, their text, and the HTML the quiz
 * player shows.
 * Server-only.
 *
 * @module
 */
import { catalogue, countsFor, domainsOf } from "./catalogue.ts"
import { toHtml, toPlain } from "./markdown.ts"
import { api } from "./srs.ts"
import { number, type Tag } from "./tags.ts"

/** Most question ids one request for question text may name. */
export const MAX_TEXT_IDS = 100

/** The first `n` characters of a question's plain text, for tables. */
export const shorten = (s: string, n = 140) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/**
 * The dashboard's index for the questions someone has answered, worked out from the catalogue with no request to
 * SRS: each known question's exam and domain tag ids (`type` and `text` are left empty, see {@link questionDetails}); the tags those
 * questions carry, with every domain of each exam among them; and question counts for those exams and domains and
 * for the whole bank, which the dashboard needs for coverage and domain weights. A question no longer in the bank is
 * left out.
 */
export const answeredIndex = async (ids: string[], visitor?: Request) => {
  const c = await catalogue(visitor)
  const counts = countsFor(c)
  const questions: Record<string, { type: string, text: string, tags: string[], quizzes: string[] }> = {}
  const used = new Set<string>()
  for (const id of ids) {
    const tags = c.questions.get(id)
    if (!tags) continue
    questions[id] = { type: "", text: "", tags, quizzes: [] }
    for (const t of tags) used.add(t)
  }
  for (const id of [...used]) {
    const tag = c.tags.get(id)
    if (tag?.type === "exam") for (const d of domainsOf(c, tag.name)) used.add(d.id)
  }
  const tags = Object.fromEntries([...used].flatMap(id => {
    const t = c.tags.get(id)
    return t ? [[id, { type: t.type, name: t.name, description: t.description }]] : []
  }))
  const counted = Object.fromEntries(
    Object.entries(tags).filter(([, t]) => t.type === "exam" || t.type === "domain").map(([id]) => [id, counts.get(id) ?? 0]))
  return {
    questions,
    tags,
    quizzes: {} as Record<string, { slug: string, title: string, tags: string[] }>,
    counts: { all: c.questions.size, ...counted },
  }
}

/** What the dashboard's recent-answers table shows of a question: its short text and its objective numbers. */
export type QuestionDetail = { text: string, objectives: string[] }

/** The short plain text and objective numbers (such as 2.3) of these questions, by id: one request to SRS. */
export const questionDetails = async (ids: string[], visitor?: Request): Promise<Record<string, QuestionDetail>> => {
  const wanted = [...new Set(ids.filter(id => /^[\w-]+$/.test(id)))].slice(0, MAX_TEXT_IDS)
  if (!wanted.length) return {}
  type Resource = { id: string, attributes: Record<string, any>, relationships?: { tags?: { data?: { id: string }[] } } }
  const { data, included = [] } = await api<{ data: Resource[], included?: Resource[] }>(
    `/question?filter[id][in]=${wanted.join(",")}&fields[question]=text,tags&include=tags&fields[tag]=type,name`
      + `&page[size]=${MAX_TEXT_IDS}&page[total]=false`, visitor)
  const objectives = new Map(included.filter(t => t.attributes.type === "objective").map(t => [t.id, number(t.attributes as Tag)]))
  return Object.fromEntries(data.map(q => [q.id, {
    text: shorten(toPlain(q.attributes.text ?? "")),
    objectives: (q.relationships?.tags?.data ?? []).flatMap(t => (objectives.has(t.id) ? [objectives.get(t.id)!] : [])),
  }]))
}

/** Add HTML for every Markdown field, plain labels for option and sortable-list items, and the shortened plain text, for the quiz player. */
export const withRendering = (q: any) => {
  const html: Record<string, string | string[]> = { text: toHtml(q.text) }
  if (q.explanation) html.explanation = toHtml(q.explanation)
  if (q.options) html.options = q.options.map((o: any) => toHtml(o.text))
  for (const k of ["prompts", "responses", "items"]) if (q[k]) html[k] = q[k].map(toHtml)
  return {
    ...q,
    html,
    plain: {
      text: shorten(toPlain(q.text ?? "")),
      ...(q.responses ? { responses: q.responses.map(toPlain) } : {}),
      ...(q.items ? { items: q.items.map(toPlain) } : {}),
    },
  }
}
