/**
 * The exam resource, read from SRS. An exam is a tag of type exam, and every
 * question carrying that tag belongs to it. Domains are the domain tags named
 * under the exam, such as `cisco:300-435:5.0`. Server-only.
 *
 * Exams, their domains and their question indexes come from the catalogue
 * (catalogue.ts), with no request to SRS; only the questions themselves are
 * read, at most 20 at a time by id.
 *
 * @module
 */
import { type Catalogue, catalogue, countsFor, domainAssignments, domainsOf, mapLimited, tagsOfType } from "./catalogue.ts"
import { HttpError } from "./http.ts"
import { api, ApiError } from "./srs.ts"

export const MAX_IDS = 20

type Resource = { type: string, id: string, attributes: Record<string, any>, relationships?: Record<string, { data?: any }> }
type Collection = { data: Resource[], included?: Resource[] }

export { mapLimited }

/** Every exam that has questions, with its vendor and its question and domain counts, ordered by name. */
export const listExams = async (visitor?: Request) => {
  const c = await catalogue(visitor)
  const counts = countsFor(c)
  const vendors = new Map(tagsOfType(c, "vendor").map(v => [v.name, v.description]))
  return tagsOfType(c, "exam")
    .map(exam => {
      const vendor = exam.name.split(":")[0]
      return {
        name: exam.name,
        description: exam.description,
        vendor,
        vendor_name: vendors.get(vendor) || vendor,
        question_count: counts.get(exam.id) ?? 0,
        domain_count: domainsOf(c, exam.name).length,
        url: `/exam/${exam.name}`,
      }
    })
    .filter(exam => exam.question_count !== 0)
}

/** The question index getExam built for each exam it returned, kept out of the exam so pages don't send it. */
const indexes = new WeakMap<object, Map<string, number>>()

/** An exam not in the catalogue is looked for again in a fresh one, if the copy is older than this. */
const MISSING_RECHECK_MS = 60_000

/** One exam by tag name with its domains (in blueprint order) and how many questions each holds, or a 404. */
export const getExam = async (name: string, visitor?: Request) => {
  const find = (c: Catalogue) => tagsOfType(c, "exam").find(t => t.name === name)
  let c = await catalogue(visitor)
  let exam = find(c)
  if (!exam) {
    c = await catalogue(visitor, Date.now() - MISSING_RECHECK_MS)
    exam = find(c)
  }
  if (!exam) throw new HttpError(404, `No exam ${name}`)
  const domains = domainsOf(c, name)
  const first = domainAssignments(c, domains)
  const counts = domains.map(() => 0)
  for (const p of first.values()) counts[p]++
  const found = {
    id: exam.id,
    name: exam.name,
    description: exam.description,
    question_count: first.size,
    domains: domains.map((d, i) => ({ type: "domain", id: d.id, name: d.name, description: d.description, question_count: counts[i] })),
    url: `/exam/${exam.name}`,
  }
  indexes.set(found, first)
  return found
}

/**
 * Every question in the exam as [id, domain position, objective number], with nothing else, so the browser can
 * choose which to ask for. The objective is the first of the exam's objectives, in blueprint order, that holds the
 * question, such as "1.4", or "" when none does.
 */
export const examIndex = (exam: Awaited<ReturnType<typeof getExam>>, objectives: { name: string, question_ids: string[] }[] = []) => {
  const objectiveOf = new Map<string, string>()
  for (const o of objectives) for (const id of o.question_ids) if (!objectiveOf.has(id)) objectiveOf.set(id, o.name.split(":").pop()!)
  return [...(indexes.get(exam) ?? new Map()).entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([id, domain]) => [id, domain, objectiveOf.get(id) ?? ""] as [string, number, string])
}

/**
 * The stored questions with these ids that belong to the exam, in the order
 * asked for, with their tags, in the shape the quiz player takes: the type's
 * own fields beside the common ones.
 */
export const getExamQuestions = async (exam: { id: string }, ids: string[], visitor?: Request) => {
  if (ids.length > MAX_IDS) throw new HttpError(400, `Ask for at most ${MAX_IDS} questions at a time`)
  if (!ids.length) return []
  let document: Collection
  try {
    document = await api<Collection>(
      `/question?filter[id][in]=${ids.join(",")}&filter[tags.id]=${exam.id}&include=tags&page[size]=${MAX_IDS}&page[total]=false`
      , visitor)
  } catch (error) {
    if (error instanceof ApiError && error.status === 400) throw new HttpError(400, error.message)
    throw error
  }
  const tags = new Map((document.included ?? []).filter(r => r.type === "tag").map(t => [t.id, t.attributes]))
  const byId = new Map(
    document.data.map(q => {
      const { body: { type: _type, ...body } = {}, owner: _owner, visibility: _visibility, updated_at: _updated, ...common } = q.attributes
      const tagIds: { id: string }[] = q.relationships?.tags?.data ?? []
      return [q.id, {
        ...common,
        ...body,
        id: q.id,
        tags: tagIds.flatMap(t => (tags.has(t.id) ? [{ type: tags.get(t.id)!.type, name: tags.get(t.id)!.name, description: tags.get(t.id)!.description }] : [])),
      }]
    }))
  return ids.flatMap(id => (byId.has(id) ? [byId.get(id)] : []))
}
