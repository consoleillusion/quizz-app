import { describe, expect, test } from "bun:test"
import {
  answerExtent,
  answersInRange,
  answersInScope,
  clampRange,
  openEnded,
  type Meta,
  preparedness,
  questionInScope,
  scopeOptions,
  rollingAccuracy,
  scopeSize,
  summary,
} from "./stats.ts"

const meta: Meta = {
  tags: {
    e1: { type: "exam", name: "cisco:300-435", description: "ENAUTO" },
    d2: {
      type: "domain",
      name: "cisco:300-435:2.0",
      description: "Device-Level",
    },
    o23: {
      type: "objective",
      name: "cisco:300-435:2.3",
      description: "RESTCONF",
    },
    o210: { type: "objective", name: "cisco:300-435:2.10", description: "Ten" },
    t1: { type: "topic", name: "netconf" },
    unused: { type: "topic", name: "nothing" },
  },
  questions: {
    q1: {
      type: "multichoice",
      text: "a",
      tags: ["e1", "d2", "o23", "t1"],
      quizzes: ["z1", "z2"],
    },
    q2: {
      type: "match",
      text: "b",
      tags: ["e1", "d2", "o210"],
      quizzes: ["z2"],
    },
  },
  quizzes: {
    z1: { slug: "netconf", title: "NETCONF", tags: [] },
    z2: { slug: "quiz-1", title: "Practice Quiz 1", tags: [] },
  },
}
const at = (iso: string, question_id: string, quiz_id: string, correct: boolean) => ({
  user_id: "u",
  quiz_id,
  question_type: "x",
  question_id,
  answer: [],
  points: correct ? 1 : 0,
  correct,
  answered_at: iso,
})

describe("scope", () => {
  test("tag scopes use the question's own tags", () => {
    expect(questionInScope("tag:o23", meta)("q1")).toBe(true)
    expect(questionInScope("tag:o23", meta)("q2")).toBe(false)
    expect(questionInScope("tag:e1", meta)("q2")).toBe(true)
  })
  test("quiz scopes use the quiz the answer was given in, falling back to membership for unknown quizzes", () => {
    const answers = [
      at("2026-10-01T10:00:00Z", "q1", "z1", true),
      at("2026-10-01T11:00:00Z", "q1", "z2", false),
      at("2026-10-01T12:00:00Z", "q1", "old-quiz", true),
    ]
    expect(answersInScope(answers, "quiz:z2", meta).map(a => a.correct)).toEqual([false, true])
    expect(answersInScope(answers, "all", meta).length).toBe(3)
  })
  test("options list everything, the exams with questions, then quizzes", () => {
    const groups = Object.fromEntries(
      scopeOptions(meta).map(g => [g.label, g.options.map(o => o.label)])
    )
    expect(Object.keys(groups)).toEqual(["Everything", "Exams", "Quizzes"])
    expect(groups.Exams).toEqual(["ENAUTO"])
    expect(groups.Quizzes).toEqual(["NETCONF", "Practice Quiz 1"])
  })
})

describe("time", () => {
  test("answers stored with a numeric time (as the SRS server sends it) still count", () => {
    const iso = at("2026-10-01T10:00:00Z", "q1", "z1", true)
    const numeric = { ...iso, answered_at: Date.parse(iso.answered_at) as unknown as string }
    expect(answerExtent([numeric])).toEqual(answerExtent([iso]))
    expect(answersInRange([numeric], { from: 0, to: Date.now() }).length).toBe(1)
  })
  test("extent runs from the first answer to the last, at least an hour wide", () => {
    expect(answerExtent([])).toBe(null)
    const one = answerExtent([at("2026-10-01T10:00:00Z", "q1", "z1", true)])!
    expect(one.to - one.from).toBe(3600000)
  })
  test("a slider end within a step of its limit leaves that side open", () => {
    const extent = { from: 0, to: 10_000_000 }
    expect(openEnded({ from: 0, to: 9_000_000 }, extent, 3_600_000)).toEqual({ from: -Infinity, to: Infinity })
    expect(openEnded({ from: 5_000_000, to: 6_000_000 }, extent, 60_000)).toEqual({ from: 5_000_000, to: 6_000_000 })
  })
  test("a window is clamped to the extent, or reset when outside it", () => {
    expect(clampRange({ from: 0, to: 50 }, { from: 10, to: 100 })).toEqual({
      from: 10,
      to: 50,
    })
    expect(clampRange({ from: 200, to: 300 }, { from: 10, to: 100 })).toEqual({
      from: 10,
      to: 100,
    })
  })
  test("rolling accuracy follows answer order over the last few answers", () => {
    const answers = [
      at("2026-10-08T10:00:00Z", "q2", "z2", false),
      at("2026-10-08T09:00:00Z", "q1", "z1", true),
      at("2026-10-10T09:00:00Z", "q1", "z1", true),
    ]
    const r = rollingAccuracy(answers, 2)
    expect(r.x).toEqual([1, 2, 3])
    expect(r.accuracy).toEqual([100, 50, 50])
  })
})

test("summary reports coverage of the scope", () => {
  const answers = [
    at("2026-10-01T10:00:00Z", "q1", "z1", true),
    at("2026-10-02T10:00:00Z", "q1", "z1", false),
  ]
  expect(summary(answers, 2)).toEqual({
    answered: 2,
    correct: 1,
    percent: 50,
    distinct: 1,
    inScope: 2,
    coverage: 50,
  })
})

describe("preparedness", () => {
  test("uses each question's latest answer, scaled by how many questions the domain has answered", () => {
    const answers = [
      at("2026-10-01T10:00:00Z", "q1", "e1", false),
      at("2026-10-02T10:00:00Z", "q1", "e1", true),
      at("2026-10-02T11:00:00Z", "q2", "e1", false),
    ]
    const p = preparedness(answers, "e1", meta)!
    expect(p.domains).toEqual([
      { id: "d2", label: "2.0 Device-Level", questions: 2, answered: 2, accuracy: 50, score: 5 },
    ])
    expect(p.score).toBe(5)
  })
  test("an exam with no answers is 0, and a tag that is not an exam with domains is null", () => {
    expect(preparedness([], "e1", meta)!.score).toBe(0)
    expect(preparedness([], "t1", meta)).toBe(null)
  })
})

describe("counts from the server", () => {
  const counted: Meta = { ...meta, counts: { all: 900, e1: 120, d2: 40 } }
  test("scopeSize prefers the server's count and falls back to the questions it knows", () => {
    expect(scopeSize("all", counted)).toBe(900)
    expect(scopeSize("tag:e1", counted)).toBe(120)
    expect(scopeSize("tag:o23", counted)).toBe(1)
    expect(scopeSize("all", meta)).toBe(2)
  })
  test("preparedness weights domains by the server's count, not just the answered questions", () => {
    const answers = [at("2026-10-02T10:00:00Z", "q1", "e1", true)]
    expect(preparedness(answers, "e1", counted)!.domains[0].questions).toBe(40)
  })
})
