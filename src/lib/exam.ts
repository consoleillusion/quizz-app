// Choosing which questions an exam serves next. Pure: no DOM, storage or database access, so the
// browser and the tests share it.
//
// The next question's domain is a weighted random choice, then its objective within that domain is
// another, and the question within the objective follows a strict order of precedence.
//   area weight    (1 - accuracy)^WEAKNESS * (1 + NOVELTY / (1 + asked / NOVELTY_SCALE)), never below MIN_AREA_WEIGHT
//                  An area is a domain or an objective. Accuracy is smoothed with one right and one wrong answer,
//                  so an untouched area reads 50%. Squaring the error rate leans hard towards weak areas: an area
//                  at 30% right weighs about six times one at 80%. The novelty bonus fades as answers pile up, so
//                  thinly asked areas are drawn more often. "asked" counts every answer given, repeats included.
//   question order 1. never answered
//                  2. answered but not yet understood: the lower its share of right answers, the sooner
//                  3. understood: more than UNDERSTOOD_ABOVE of its answers were right, so it counts as answered
//                     correctly. These come last, the least asked first. The cutoff keeps a question you got
//                     wrong once among many right answers from being asked for ever, and keeps a question you
//                     got right once from being shelved for good.
//                  Ties are broken at random.

/** How many questions are fetched at a time, and how few waiting ones trigger the next fetch. */
export const BATCH = 10
export const NOVELTY = 2
export const NOVELTY_SCALE = 10
export const WEAKNESS = 2
export const MIN_AREA_WEIGHT = 0.05
export const UNDERSTOOD_ABOVE = 0.85

/** A question of the exam index: its domain position and its objective number, such as "1.4" ("" if none). */
export type IndexedQuestion = { id: string; domain: number; objective: string }
export type Tally = { asked: number; correct: number }
export type History = Record<string, Tally>

export const tallyAnswers = (answers: { question_id: string; correct: boolean }[]) => {
  // Purpose: per-question counts of answers given and answers that were right
  const history: History = {}
  for (const a of answers) {
    const t = (history[a.question_id] ??= { asked: 0, correct: 0 })
    t.asked++
    if (a.correct) t.correct++
  }
  return history
}

export const domainTallies = (index: IndexedQuestion[], history: History, domainCount: number) => {
  // Purpose: per-domain counts of answers given and right, over the questions in the exam index
  const tallies: Tally[] = Array.from({ length: domainCount }, () => ({ asked: 0, correct: 0 }))
  for (const q of index) {
    const t = history[q.id]
    if (t && tallies[q.domain]) {
      tallies[q.domain].asked += t.asked
      tallies[q.domain].correct += t.correct
    }
  }
  return tallies
}

export const objectiveTallies = (index: IndexedQuestion[], history: History) => {
  // Purpose: per-objective counts of answers given and right, over the questions in the exam index
  const tallies = new Map<string, Tally>()
  for (const q of index) {
    const t = history[q.id]
    const o = tallies.get(q.objective) ?? { asked: 0, correct: 0 }
    tallies.set(q.objective, o)
    if (t) {
      o.asked += t.asked
      o.correct += t.correct
    }
  }
  return tallies
}

export const areaWeight = ({ asked, correct }: Tally) => {
  // Purpose: how strongly a domain or objective should be drawn: weak and thinly asked areas weigh more
  const accuracy = (correct + 1) / (asked + 2)
  const novelty = 1 + NOVELTY / (1 + asked / NOVELTY_SCALE)
  return Math.max(MIN_AREA_WEIGHT, (1 - accuracy) ** WEAKNESS * novelty)
}

export const questionRank = (t?: Tally): [number, number] =>
  // Purpose: sort key for a question within its domain; lower is asked sooner. [tier, tie value within the tier]
  !t || !t.asked
    ? [0, 0]
    : t.correct / t.asked > UNDERSTOOD_ABOVE
      ? [2, t.asked]
      : [1, t.correct / t.asked]

export const domainShares = (tallies: Tally[], present: boolean[]) => {
  // Purpose: each domain's share (0..1) of the next draw; domains with no questions get 0
  const weights = tallies.map((t, i) => (present[i] ? areaWeight(t) : 0))
  const total = weights.reduce((a, b) => a + b, 0)
  return weights.map(w => (total ? w / total : 0))
}

const pickWeighted = <T>(items: T[], weight: (x: T) => number, rng: () => number) => {
  // Purpose: one item chosen with probability proportional to its weight
  const weights = items.map(weight)
  const total = weights.reduce((a, b) => a + b, 0)
  if (!total) return items[Math.floor(rng() * items.length)]
  let r = rng() * total
  for (const [i, item] of items.entries()) {
    r -= weights[i]
    if (r < 0) return item
  }
  return items[items.length - 1]
}

const pickFirst = <T>(items: T[], rank: (x: T) => [number, number], rng: () => number) => {
  // Purpose: one of the items with the lowest rank, chosen at random among those tied
  const ranks = items.map(rank)
  const best = ranks.reduce((m, r) => (r[0] < m[0] || (r[0] === m[0] && r[1] < m[1]) ? r : m))
  const tied = items.filter((_, i) => ranks[i][0] === best[0] && ranks[i][1] === best[1])
  return tied[Math.floor(rng() * tied.length)]
}

export const drawQuestions = ({
  index,
  history,
  domainCount,
  exclude = [],
  waiting = [],
  objective,
  count = BATCH,
  rng = Math.random,
}: {
  index: IndexedQuestion[]
  history: History
  domainCount: number
  exclude?: string[]
  waiting?: string[]
  objective?: string
  count?: number
  rng?: () => number
}) => {
  // Purpose: choose up to `count` distinct question ids: a domain by weight, an objective in it by weight, then a
  // question in that. With `objective`, only that objective's questions are drawn. Questions in `exclude` (already
  // served this visit) are skipped until fewer than `count` remain; then only those in `waiting` (served and not yet
  // answered) are skipped, so a small exam or objective comes round again.
  const scope = objective ? index.filter(q => q.objective === objective) : index
  const skip = new Set(exclude)
  let pool = scope.filter(q => !skip.has(q.id))
  if (pool.length < count) {
    const held = new Set(waiting)
    pool = scope.filter(q => !held.has(q.id))
  }
  const domainWeights = domainShares(
    domainTallies(index, history, domainCount),
    Array.from({ length: domainCount }, () => true)
  )
  const objectiveWeights = new Map([...objectiveTallies(index, history)].map(([o, t]) => [o, areaWeight(t)]))
  const tree = new Map<number, Map<string, IndexedQuestion[]>>()
  for (const q of pool) {
    const objectives = tree.get(q.domain) ?? new Map<string, IndexedQuestion[]>()
    tree.set(q.domain, objectives)
    objectives.set(q.objective, [...(objectives.get(q.objective) ?? []), q])
  }
  const picked: string[] = []
  while (picked.length < count && tree.size) {
    const domain = pickWeighted([...tree.keys()], d => domainWeights[d] ?? 0, rng)
    const objectives = tree.get(domain)!
    const chosen = pickWeighted([...objectives.keys()], o => objectiveWeights.get(o) ?? 0, rng)
    const list = objectives.get(chosen)!
    const q = pickFirst(list, x => questionRank(history[x.id]), rng)
    picked.push(q.id)
    list.splice(list.indexOf(q), 1)
    if (!list.length) objectives.delete(chosen)
    if (!objectives.size) tree.delete(domain)
  }
  return picked
}
