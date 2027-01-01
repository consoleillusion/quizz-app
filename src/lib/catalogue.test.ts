import { afterEach, describe, expect, test } from "bun:test"
import { type Catalogue, countsFor, domainAssignments, domainsOf, readCatalogue, setCatalogue } from "./catalogue.ts"
import { answeredIndex } from "./catalog.ts"
import { examIndex, getExam, listExams } from "./exams.ts"

const tag = (id: string, type: string, name: string, description = "") => [id, { id, type, name, description }] as const

const fixture = (): Catalogue => ({
  tags: new Map([
    tag("v", "vendor", "cisco", "Cisco"),
    tag("e", "exam", "cisco:300-435", "ENAUTO"),
    tag("e2", "exam", "cisco:999", "Empty"),
    tag("d1", "domain", "cisco:300-435:1.0", "One"),
    tag("d2", "domain", "cisco:300-435:2.0", "Two"),
    tag("d10", "domain", "cisco:300-435:10.0", "Ten"),
    tag("o", "objective", "cisco:300-435:2.3", "RESTCONF"),
  ]),
  questions: new Map([
    ["q1", ["v", "e", "d2", "o"]],
    ["q2", ["v", "e", "d1", "d2"]],
    ["q3", ["v", "e", "d10"]],
    ["q4", ["v", "e"]],
  ]),
  at: Date.now(),
})

afterEach(() => setCatalogue(undefined))

describe("catalogue helpers", () => {
  test("domains come in blueprint order, with numbers in numeric order", () => {
    expect(domainsOf(fixture(), "cisco:300-435").map(d => d.id)).toEqual(["d1", "d2", "d10"])
  })
  test("each question counts once, in its first domain, and one with no domain is left out", () => {
    const c = fixture()
    expect([...domainAssignments(c, domainsOf(c, "cisco:300-435"))].sort()).toEqual([["q1", 1], ["q2", 0], ["q3", 2]])
  })
  test("tag counts count each question once", () => {
    const counts = countsFor(fixture())
    expect(counts.get("e")).toBe(4)
    expect(counts.get("d2")).toBe(2)
    expect(counts.get("e2")).toBeUndefined()
  })
})

describe("exams from the catalogue", () => {
  test("the list has each exam with questions, its vendor and its counts", async () => {
    setCatalogue(fixture())
    expect(await listExams()).toEqual([
      { name: "cisco:300-435", description: "ENAUTO", vendor: "cisco", vendor_name: "Cisco", question_count: 4, domain_count: 3, url: "/exam/cisco:300-435" },
    ])
  })
  test("an exam has its domains with their question counts, and an index of questions with a domain", async () => {
    setCatalogue(fixture())
    const exam = await getExam("cisco:300-435")
    expect(exam.question_count).toBe(3)
    expect(exam.domains.map(d => [d.id, d.question_count])).toEqual([["d1", 1], ["d2", 1], ["d10", 1]])
    expect(examIndex(exam)).toEqual([["q1", 1, ""], ["q2", 0, ""], ["q3", 2, ""]])
    expect(examIndex(exam, [{ name: "x:1.2", question_ids: ["q2"] }, { name: "x:1.3", question_ids: ["q2", "q3"] }]))
      .toEqual([["q1", 1, ""], ["q2", 0, "1.2"], ["q3", 2, "1.3"]])
  })
})

describe("the dashboard index", () => {
  test("has the answered questions' tags, every domain of their exams, and counts", async () => {
    setCatalogue(fixture())
    const index = await answeredIndex(["q1", "gone"])
    expect(Object.keys(index.questions)).toEqual(["q1"])
    expect(Object.keys(index.tags).sort()).toEqual(["d1", "d10", "d2", "e", "o", "v"])
    expect(index.counts).toEqual({ all: 4, e: 4, d1: 1, d2: 2, d10: 1 })
  })
})

describe("reading the catalogue", () => {
  test("builds each question's tags from the exam and domain tags' question lists, reading every page", async () => {
    const seen: string[] = []
    const tagPage = (type: string, page: number) => {
      if (type === "vendor") return [{ id: "v", attributes: { type, name: "cisco", description: "Cisco" } }]
      if (type === "exam") return [{ id: "e", attributes: { type, name: "cisco:1" }, relationships: { questions: { data: [{ id: "q1" }, { id: "q2" }] } } }]
      return [{ id: `d${page}`, attributes: { type, name: `cisco:1:${page}.0` }, relationships: { questions: { data: [{ id: `q${page}` }] } } }]
    }
    const read = async (url: string) => {
      seen.push(url)
      const type = /filter\[type\]=(\w+)/.exec(url)![1]
      const page = Number(/page\[number\]=(\d+)/.exec(url)![1])
      return { data: tagPage(type, page), meta: { page: { pages: type === "domain" ? 2 : 1 } } }
    }
    const c = await readCatalogue(undefined, read)
    expect(Object.fromEntries(c.questions)).toEqual({ q1: ["e", "d1"], q2: ["e", "d2"] })
    expect(c.tags.get("v")?.description).toBe("Cisco")
    expect(seen).toHaveLength(4)
    expect(seen.every(u => u.includes("page[size]=100&"))).toBe(true)
    expect(seen.some(u => u.includes("type=vendor") && u.includes("questions"))).toBe(false)
  })
})
