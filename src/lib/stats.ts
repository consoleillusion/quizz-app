// Pure dashboard maths: which answers fall in a scope and time range, the trend line uPlot
// plots, and preparedness. No DOM or storage access here.
//
// A scope is a string: all | tag:<tag id> | quiz:<quiz id>
import { ascend, map, pipe, sortWith, toPairs, uniq, values } from "ramda"
import type { AnswerRecord } from "./progress.ts"
import { label, type Tag } from "./tags.ts"

export type QuestionMeta = {
  type: string
  text: string
  tags: string[]
  quizzes: string[]
}
export type QuizMeta = { slug: string; title: string; tags: string[] }
export type Meta = {
  questions: Record<string, QuestionMeta>
  tags: Record<string, Tag>
  quizzes: Record<string, QuizMeta>
  /** Question counts by tag id, and "all" for the whole bank; tags missing here are counted from `questions`. */
  counts?: Record<string, number>
}
const HOUR = 3_600_000

export const questionInScope =
  (scope: string, meta: Meta) => (questionId: string, quizId?: string) => {
    // Purpose: true when a question (optionally as answered in a given quiz) belongs to the scope
    if (scope === "all") return true
    const [kind, id] = scope.split(":")
    const q = meta.questions[questionId]
    if (!q) return false
    if (kind === "tag") return q.tags.includes(id)
    return quizId && meta.quizzes[quizId] ? quizId === id : q.quizzes.includes(id)
  }

export const answersInScope = (answers: AnswerRecord[], scope: string, meta: Meta) =>
  // Purpose: the answers whose question, in the quiz it was answered in, belongs to the scope
  answers.filter(a => questionInScope(scope, meta)(a.question_id, a.quiz_id))

export const answersInRange = (
  answers: AnswerRecord[],
  { from, to }: { from: number; to: number }
) =>
  // Purpose: the answers given between two times (ms), inclusive
  answers.filter(a => {
    const t = new Date(a.answered_at).getTime()
    return t >= from && t <= to
  })

export const answerExtent = (answers: AnswerRecord[]) => {
  // Purpose: the time span from the first answer to the last (at least an hour wide), or null when there are none
  if (!answers.length) return null
  const times = answers.map(a => new Date(a.answered_at).getTime())
  const to = Math.max(...times)
  return { from: Math.min(Math.min(...times), to - HOUR), to }
}

export const openEnded = (
  range: { from: number; to: number },
  extent: { from: number; to: number },
  step: number
) => ({
  // Purpose: the window to filter by: a slider end within one step of its limit means "from the first answer" or
  // "up to the latest", so answers the slider's step would round off, and ones given after the page or a bookmarked
  // URL fixed its limits, still count
  from: range.from <= extent.from + step ? -Infinity : range.from,
  to: range.to >= extent.to - step ? Infinity : range.to,
})

export const clampRange = (
  range: { from: number; to: number },
  extent: { from: number; to: number }
) => {
  // Purpose: keep a chosen window inside the extent, falling back to the whole extent when it doesn't overlap
  const from = Math.max(range.from, extent.from),
    to = Math.min(range.to, extent.to)
  return from < to ? { from, to } : { ...extent }
}

export const ROLLING_WINDOW = 20

export const rollingAccuracy = (answers: AnswerRecord[], window = ROLLING_WINDOW) => {
  // Purpose: % correct over the last `window` answers at each answer, in the order answered, for a trend line
  // with no gaps for days without practice; x is the answer's number and `at` its time (ms)
  const sorted = [...answers].sort((a, b) => new Date(a.answered_at).getTime() - new Date(b.answered_at).getTime())
  const hits = sorted.map(a => (a.correct ? 1 : 0))
  return {
    x: sorted.map((_, i) => i + 1),
    at: sorted.map(a => new Date(a.answered_at).getTime()),
    accuracy: hits.map((_, i) => {
      const recent = hits.slice(Math.max(0, i + 1 - window), i + 1)
      return Math.round((recent.reduce((n: number, h) => n + h, 0) / recent.length) * 1000) / 10
    }),
  }
}

/** How many questions a scope holds, from the server's counts where it sent one. */
export const scopeSize = (scope: string, meta: Meta) => {
  const key = scope === "all" ? "all" : scope.startsWith("tag:") ? scope.slice(4) : null
  if (key && meta.counts?.[key] !== undefined) return meta.counts[key]
  return Object.keys(meta.questions).filter(id => questionInScope(scope, meta)(id)).length
}

export const summary = (answers: AnswerRecord[], inScope: number) => {
  // Purpose: headline numbers: answers given, % correct, distinct questions answered and coverage of the scope
  const correct = answers.filter(a => a.correct).length
  const distinct = new Set(answers.map(a => a.question_id)).size
  return {
    answered: answers.length,
    correct,
    percent: answers.length ? Math.round((correct / answers.length) * 100) : null,
    distinct,
    inScope,
    coverage: inScope ? Math.min(100, Math.round((distinct / inScope) * 100)) : null,
  }
}

export const scopeOptions = (meta: Meta) => {
  // Purpose: the grouped choices for the scope selector: everything, each exam with questions, then quizzes
  const used = new Set(uniq(values(meta.questions).flatMap((q: QuestionMeta) => q.tags)))
  const exams = toPairs(meta.tags)
    .filter(([id, t]) => t.type === "exam" && used.has(id))
    .sort(([, a], [, b]) => a.name.localeCompare(b.name, undefined, { numeric: true }))
  return [
    { label: "Everything", options: [{ value: "all", label: "All answers" }] },
    { label: "Exams", options: map(([id, t]: [string, Tag]) => ({ value: `tag:${id}`, label: label(t) }), exams) },
    {
      label: "Quizzes",
      options: pipe(
        toPairs,
        sortWith([ascend(([, q]: [string, QuizMeta]) => q.title)]),
        map(([id, q]: [string, QuizMeta]) => ({
          value: `quiz:${id}`,
          label: q.title,
        }))
      )(meta.quizzes),
    },
  ].filter(g => g.options.length)
}

/** Distinct questions a domain needs answered before its accuracy counts in full toward preparedness. */
export const FULL_CONFIDENCE = 20

export const latestAnswers = (answers: AnswerRecord[]) =>
  // Purpose: each question's most recent answer, so old mistakes stop counting once a question is answered right
  [...new Map(
    [...answers]
      .sort((a, b) => new Date(a.answered_at).getTime() - new Date(b.answered_at).getTime())
      .map(a => [a.question_id, a])
  ).values()]

export const preparedness = (answers: AnswerRecord[], examId: string, meta: Meta) => {
  // Purpose: an exam's readiness (0-100) and its domains': each domain's accuracy on the latest answer to each
  // question, scaled down until FULL_CONFIDENCE questions are answered, then weighted by the domain's share of
  // the exam's questions (which follows the blueprint); null when the exam has no domains with questions
  const exam = meta.tags[examId]
  if (!exam) return null
  const latest = latestAnswers(answers)
  const rows = toPairs(meta.tags)
    .filter(([, t]) => t.type === "domain" && t.name.startsWith(`${exam.name}:`))
    .sort(([, a], [, b]) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    .map(([id, t]) => {
      const questions = meta.counts?.[id] ?? Object.values(meta.questions).filter(q => q.tags.includes(id)).length
      const mine = latest.filter(a => meta.questions[a.question_id]?.tags.includes(id))
      const correct = mine.filter(a => a.correct).length
      const accuracy = mine.length ? correct / mine.length : 0
      return {
        id,
        label: label(t),
        questions,
        answered: mine.length,
        accuracy: mine.length ? Math.round(accuracy * 100) : null,
        score: Math.round(accuracy * Math.min(1, mine.length / FULL_CONFIDENCE) * 100),
      }
    })
    .filter(r => r.questions > 0)
  const total = rows.reduce((n, r) => n + r.questions, 0)
  if (!total) return null
  return {
    score: Math.round(rows.reduce((n, r) => n + (r.score * r.questions) / total, 0)),
    domains: rows,
  }
}
