import { describe, expect, test } from "bun:test"
import { MAX_COMMENT, reportDocument } from "./report.ts"

describe("reportDocument", () => {
  test("links the question and keeps the reason and comment", () => {
    expect(reportDocument("q1", "typo", "  teh  ")).toEqual({
      data: {
        type: "report",
        attributes: { reason: "typo", comment: "teh" },
        relationships: { question: { data: { type: "question", id: "q1" } } },
      },
    })
  })

  test("leaves out an empty comment and trims a long one", () => {
    expect(reportDocument("q1", "other", "   ").data.attributes).toEqual({ reason: "other" })
    expect(reportDocument("q1", "other", "x".repeat(MAX_COMMENT + 5)).data.attributes.comment).toHaveLength(MAX_COMMENT)
  })
})
