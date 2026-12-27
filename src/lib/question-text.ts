// The short plain text and objective numbers of questions this browser has been shown, kept in localStorage so the
// dashboard can list recent answers without asking the server. The exam player adds to it; the dashboard reads it and fills the gaps from
// the server. The oldest entries go once there are more than MAX_ENTRIES.

const KEY = "techstudy:question-detail"

/** What the dashboard shows of a question. */
export type QuestionDetail = { text: string, objectives: string[] }
export const MAX_ENTRIES = 3000
export const MAX_LENGTH = 140

/** The first MAX_LENGTH characters of a text, with an ellipsis when cut, as the server shortens it. */
export const shorten = (s: string, n = MAX_LENGTH) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

const read = (): Record<string, QuestionDetail> => {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? "{}")
    return value && typeof value === "object" ? value : {}
  } catch {
    return {}
  }
}

/** Every remembered question by id. */
export const loadDetails = () => read()

/** Remember questions by id, dropping the oldest past MAX_ENTRIES. Storage that is full or blocked is ignored. */
export const rememberDetails = (details: Record<string, QuestionDetail>) => {
  const entries = Object.entries({ ...read(), ...details })
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(entries.slice(-MAX_ENTRIES))))
  } catch {
    // Storage is full or turned off: the dashboard asks the server instead.
  }
}
