<script lang="ts">
// An exam: an unbroken run of questions. Whenever BATCH or fewer served questions are still unanswered, BATCH more are
// drawn and fetched in the background. Which ones is decided here from this learner's answer history, by domain and
// then by objective (see lib/exam.ts). With ?objective=1.4 in the address, only that objective's questions are drawn.
// Client-only, because the history lives in this browser (and is merged with the server's when signed in).

import { onMount } from "svelte"
import Button from "wacss/components/Button/Button.svelte"
import Notice from "wacss/components/Notice/Notice.svelte"
import {
  areaWeight,
  BATCH,
  domainShares,
  domainTallies,
  drawQuestions,
  type History,
  type IndexedQuestion,
  objectiveTallies,
  tallyAnswers,
} from "../lib/exam.ts"
import { type AnswerRecord, loadLog, syncLog } from "../lib/progress.ts"
import { rememberDetails } from "../lib/question-text.ts"
import { label, number } from "../lib/tags.ts"
import Quiz from "./Quiz.svelte"

// outline: the exam's domains, each with its objectives ({name, description}), in blueprint order.
let { exam, outline = [] }: { exam: any, outline?: { name: string, description: string, objectives: { name: string, description: string }[] }[] } = $props()

// Answers carry the exam's tag id as their quiz_id; the server keeps no such quiz and drops it.
const player = { id: exam.id, name: exam.name, title: exam.description || exam.name }

let index: IndexedQuestion[] = $state([])
let history: History = $state({})
let items: any[] = $state([])
let answeredSlots = $state(new Set<number>())
let loading = $state(true)
let failure = $state("")
let filter = $state("")
let fetching = false
const served: string[] = []

const filterTitle = $derived.by(() => {
  // Purpose: "1.4 Description" for the objective being practised, or the bare number if the outline lacks it
  const o = outline.flatMap(d => d.objectives).find(o => number(o as any) === filter)
  return o ? label({ type: "objective", ...o }) : filter
})

const rows = $derived.by(() => {
  // Purpose: one row per domain, then one per objective in it: answers given, % right and share of the next draw
  const tallies = domainTallies(index, history, exam.domains.length)
  const shares = domainShares(tallies, exam.domains.map((d: any) => d.question_count > 0))
  const byObjective = objectiveTallies(index, history)
  const percent = (t: { asked: number, correct: number }) => (t.asked ? Math.round((t.correct / t.asked) * 100) : null)
  return exam.domains.flatMap((d: any, i: number) => {
    const objectives = (outline.find(o => number(o as any) === number(d))?.objectives ?? [])
      .map(o => ({ o, t: byObjective.get(number(o as any)) }))
      .filter(({ t }) => t)
    const weights = objectives.map(({ t }) => areaWeight(t!))
    const total = weights.reduce((a, b) => a + b, 0)
    return [
      { kind: "domain", title: label(d), asked: tallies[i].asked, percent: percent(tallies[i]), share: Math.round(shares[i] * 100) },
      ...objectives.map(({ o, t }, k) => ({
        kind: "objective",
        title: label({ type: "objective", ...o }),
        number: number(o as any),
        asked: t!.asked,
        percent: percent(t!),
        share: total ? Math.round(shares[i] * (weights[k] / total) * 100) : 0,
      })),
    ]
  })
})

async function get(path: string) {
  // Purpose: fetch JSON from this exam's question endpoint, throwing a readable error when it fails
  const r = await fetch(`/exam/${exam.name}/questions${path}`, { headers: { accept: "application/json" } })
  if (!r.ok) throw new Error(`The server answered ${r.status}`)
  return r.json()
}

function waiting() {
  // Purpose: the ids of questions served but not yet answered
  return items.flatMap((q, i) => (answeredSlots.has(i) ? [] : [q.id]))
}

async function refill() {
  // Purpose: while BATCH or fewer questions wait unanswered, draw and fetch BATCH more and add them to the run
  if (fetching) return
  fetching = true
  try {
    while (waiting().length <= BATCH) {
      const ids = drawQuestions({
        index,
        history: $state.snapshot(history),
        domainCount: exam.domains.length,
        exclude: served,
        waiting: waiting(),
        objective: filter || undefined,
      })
      if (!ids.length) break
      const { items: next } = await get(`?filter[id]=${ids.join(",")}`)
      if (!next.length) break
      served.push(...ids)
      rememberDetails(Object.fromEntries(next.map((q: any) => [q.id, {
        text: q.plain?.text ?? "",
        objectives: (q.tags ?? []).filter((t: any) => t.type === "objective").map(number),
      }])))
      items.push(...next)
      failure = ""
    }
  } catch (e) {
    failure = `Couldn't load more questions. ${(e as Error).message}`
  } finally {
    fetching = false
  }
}

function onanswer(record: AnswerRecord, slot: number) {
  // Purpose: count the answer toward the results straight away, so the next draw sees it, and top up the run
  const t = (history[record.question_id] ??= { asked: 0, correct: 0 })
  t.asked++
  if (record.correct) t.correct++
  answeredSlots.add(slot)
  answeredSlots = new Set(answeredSlots)
  refill()
}

onMount(async () => {
  // Purpose: load the question index and this learner's history, then serve the first questions
  filter = new URL(location.href).searchParams.get("objective") ?? ""
  try {
    const [{ questions }, log] = await Promise.all([
      get(""),
      syncLog()
        .then(r => r.answers)
        .catch(() => loadLog()),
    ])
    index = questions.map(([id, domain, objective]: [string, number, string]) => ({ id, domain, objective: objective ?? "" }))
    const inExam = new Set(index.map(q => q.id))
    history = tallyAnswers(log.filter(a => inExam.has(a.question_id)))
    await refill()
  } catch (e) {
    failure = `Couldn't load the exam. ${(e as Error).message}`
  }
  loading = false
})
</script>

{#if loading}
  <p>Loading exam…</p>
{:else}
  <div class="stack">
    {#if filter}
      <Notice variant="informational">Practising only objective {filterTitle}. <a href={exam.url}>Practise every objective</a></Notice>
    {/if}
    {#if failure}<Notice variant="danger" role="alert" text={failure} />{/if}
    {#if items.length}
      {#if !filter}
        <details>
          <summary>Your results by domain and objective</summary>
          <div class="stack">
            <div class="scroll"><table>
              <thead><tr><th>Area</th><th>Answers</th><th>Right</th><th>Next draw</th></tr></thead>
              <tbody>
                {#each rows as r}
                  <tr>
                    {#if r.kind === "domain"}<th scope="row">{r.title}</th>{:else}<td class="objective"><a href={`?objective=${r.number}`}>{r.title}</a></td>{/if}
                    <td>{r.asked}</td><td>{r.percent === null ? "–" : `${r.percent}%`}</td><td>{r.share}%</td>
                  </tr>
                {/each}
              </tbody>
            </table></div>
            <small>Questions are drawn in these proportions: domains and objectives you get wrong more, or have been asked less, come up more often.</small>
          </div>
        </details>
      {/if}
      <Quiz exam={player} questions={items} {onanswer} />
    {:else if failure}
      <div class="cluster"><Button label="Try again" onclick={refill} /></div>
    {:else}
      <p>{filter ? "This objective has no questions." : "This exam has no questions yet."}</p>
    {/if}
  </div>
{/if}

<style>
  .objective { padding-inline-start: 2em; }
  th[scope="row"] { text-align: start; }
</style>
