/**
 * Reports of problems with a question, sent to the SRS `report` table
 * (srs/schema/report.yml). Anyone can send one; only admins read them.
 *
 * @module
 */
import { api } from "./account.ts"

/** The reasons a learner can pick, as the schema's enum lists them. */
export const REASONS = ["wrong answer", "unclear question", "unclear explanation", "typo", "other"] as const
export type Reason = (typeof REASONS)[number]

/** The longest comment the schema accepts. */
export const MAX_COMMENT = 2000

/** The JSON:API document for one report. */
export const reportDocument = (questionId: string, reason: Reason, comment: string) => {
  // Purpose: build the report resource, leaving out an empty comment and trimming one past the schema's limit
  const text = comment.trim().slice(0, MAX_COMMENT)
  return {
    data: {
      type: "report",
      attributes: { reason, ...(text ? { comment: text } : {}) },
      relationships: { question: { data: { type: "question", id: questionId } } },
    },
  }
}

/** Send a report; throws if the server refuses it. */
export const sendReport = async (questionId: string, reason: Reason, comment: string) => {
  // Purpose: post the report as the signed-in account, or anonymously when signed out
  await api().post("/report", reportDocument(questionId, reason, comment))
}
