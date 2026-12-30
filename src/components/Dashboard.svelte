<script lang="ts">
// Progress dashboard: reads the answer log from this browser, asks the server for an index of just the questions
// in it, filters the log by scope and time range, shows preparedness, and plots the accuracy trend with uPlot. Filters are mirrored in the URL so views can be bookmarked.

import { Check, X } from "lucide"
import { MorphIcon } from "morphicons/svelte"
import { onMount } from "svelte"
import Slider from "wacss/components/Slider/Slider.svelte"
import Stat from "wacss/components/Stat/Stat.svelte"
import TextInput from "wacss/components/TextInput/TextInput.svelte"
import { signedInUserId } from "../lib/account.ts"
import { type AnswerRecord, syncLog } from "../lib/progress.ts"
import { loadDetails, type QuestionDetail, rememberDetails } from "../lib/question-text.ts"
import {
  answerExtent,
  answersInRange,
  answersInScope,
  clampRange,
  openEnded,
  FULL_CONFIDENCE,
  type Meta,
  preparedness,
  ROLLING_WINDOW,
  rollingAccuracy,
  scopeOptions,
  scopeSize,
  summary,
} from "../lib/stats.ts"
import { label } from "../lib/tags.ts"
import TimeChart from "./TimeChart.svelte"

const params = new URLSearchParams(location.search)
const loggedIn = !!signedInUserId()
let log: AnswerRecord[] = $state([])
let ready = $state(false)
let synced = $state(false)
const EMPTY: Meta = { questions: {}, tags: {}, quizzes: {}, counts: {} }
let meta: Meta = $state(EMPTY)
let indexFailed = $state(false)
let details: Record<string, QuestionDetail> = $state({})
const asked = new Set<string>()
const groups = $derived(scopeOptions(meta))
let scope = $state(params.get("scope") || "all")
// The scope picker is a searchable combobox (a text input with a datalist): typing filters the choices, and the
// scope changes once the text matches one of them.
const choices = $derived(groups.flatMap(g => g.options.map(o => ({ ...o, group: g.label }))))
const labelOf = (value: string) => choices.find(o => o.value === value)?.label ?? ""
let query = $state(labelOf(scope))
function pick() {
  // Purpose: switch to the scope whose label the search text names exactly (any case)
  const match = choices.find(o => o.label.toLowerCase() === query.trim().toLowerCase())
  if (match) scope = match.value
}
function settle() {
  // Purpose: on leaving the search box, show the current scope again if the text names none
  if (!choices.some(o => o.label.toLowerCase() === query.trim().toLowerCase())) query = labelOf(scope)
}
$effect(() => {
  // Purpose: show the chosen scope's label when the scope changes some other way, such as an exam link
  query = labelOf(scope)
})
let lo = $state(Number(params.get("from")) || 0)
let hi = $state(Number(params.get("to")) || 0)

const inScope = $derived(answersInScope(log, scope, meta))
const extent = $derived(answerExtent(inScope))
const span = $derived(extent ? clampRange({ from: lo, to: hi }, extent) : { from: 0, to: 0 })
const step = $derived(extent && extent.to - extent.from > 7 * 86_400_000 ? 3_600_000 : 60_000)
const window_ = $derived(extent ? openEnded(span, extent, step) : span)
const shown = $derived(answersInRange(inScope, window_))
const data = $derived(rollingAccuracy(shown))
const stats = $derived(summary(shown, scopeSize(scope, meta)))
const recent = $derived(shown.slice(-50).reverse())
const examId = $derived(scope.startsWith("tag:") && meta.tags[scope.slice(4)]?.type === "exam" ? scope.slice(4) : null)
// Preparedness looks at every answer in scope, not just the time range, so it reflects where you stand now.
const prep = $derived(examId ? preparedness(inScope, examId, meta) : null)
const examRows = $derived(
  // Purpose: with no exam chosen, the preparedness of each exam you have answered questions from, best first
  examId ? [] : groups.find(g => g.label === "Exams")?.options
    .map(o => ({ value: o.value, label: o.label, answers: answersInScope(log, o.value, meta) }))
    .filter(e => e.answers.length)
    .map(e => ({ ...e, score: preparedness(e.answers, e.value.slice(4), meta)?.score ?? 0 }))
    .sort((a, b) => b.score - a.score) ?? []
)

let lastScope = scope
$effect(() => {
  // Purpose: when the scope changes (or the log first loads), widen the slider to the scope's whole span
  if (!extent) return
  if (scope !== lastScope) {
    lastScope = scope
    lo = extent.from
    hi = extent.to
    return
  }
  // An end missing from the URL starts at its limit.
  if (!lo) lo = extent.from
  if (!hi) hi = extent.to
  const clamped = clampRange({ from: lo, to: hi }, extent)
  if (clamped.from !== lo || clamped.to !== hi) {
    lo = clamped.from
    hi = clamped.to
  }
})

$effect(() => {
  // Purpose: keep the URL query in step with the filters
  // An end left at its limit stays out of the URL, so a bookmark keeps showing new answers.
  const q = new URLSearchParams({ scope })
  if (lo && Number.isFinite(window_.from)) q.set("from", String(Math.round(lo)))
  if (hi && Number.isFinite(window_.to)) q.set("to", String(Math.round(hi)))
  history.replaceState(null, "", `${location.pathname}?${q}`)
})

function when(ms: number) {
  // Purpose: format a slider position as a short local date and time
  return new Date(ms).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  })
}

function quizOf(a: AnswerRecord): { href: string; title: string } | undefined {
  // Purpose: where an answer was given, for the recent-answers table: its quiz, else the exam it belongs to
  const quiz = meta.quizzes[a.quiz_id]
  if (quiz) return { href: `/quiz/${quiz.slug}`, title: quiz.title }
  // Exam answers carry the exam's tag id as quiz_id, and answers from the server carry none, so use the question's exam.
  const examTag = [a.quiz_id, ...(meta.questions[a.question_id]?.tags ?? [])]
    .map(id => meta.tags[id])
    .find(t => t?.type === "exam")
  return examTag ? { href: `/exam/${examTag.name}`, title: label(examTag) } : undefined
}

async function post(body: object) {
  const response = await fetch("/dashboard", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`The dashboard answered ${response.status}`)
  return response.json()
}

// The recent-answers table needs each question's text and objectives: those this browser remembers, and the rest
// from the server.
$effect(() => {
  const missing = [...new Set(recent.map(a => a.question_id))]
    .filter(id => meta.questions[id] && !(id in details) && !asked.has(id))
  if (!missing.length) return
  for (const id of missing) asked.add(id)
  post({ texts: missing })
    .then(({ details: found }) => {
      details = { ...details, ...found }
      rememberDetails(found)
    })
    .catch(() => {
      for (const id of missing) asked.delete(id)
    })
})

onMount(async () => {
  // Purpose: load the answer log (merged with the server's copy when logged in), then the index of its questions
  details = loadDetails()
  ;({ answers: log, synced } = await syncLog())
  try {
    if (log.length) meta = await post({ ids: [...new Set(log.map(a => a.question_id))] })
  } catch {
    indexFailed = true
  }
  // An old bookmark may name a scope the selector no longer offers, such as a domain; start from everything then.
  if (!groups.some(g => g.options.some(o => o.value === scope))) scope = "all"
  query = labelOf(scope)
  ready = true
})
</script>

<div class="stack">
  <form onsubmit={e => e.preventDefault()}>
    <TextInput label="Scope" type="search" list="scope-options" autocomplete="off" placeholder="Type to search exams"
      bind:value={query} oninput={pick} onchange={pick} onblur={settle} />
    <datalist id="scope-options">
      {#each choices as o}<option value={o.label}>{o.group}</option>{/each}
    </datalist>
  </form>

  {#if ready}
    <small>{synced ? "Synced with your account: answers from all your devices." : loggedIn ? "Couldn't reach the server; showing answers from this browser only." : "Showing answers from this browser only."}
      {#if !loggedIn}<a href="/session?next=/dashboard">Log in</a> to see answers from all your devices.{/if}</small>
  {/if}
  {#if !ready}
    <p>Loading your answers…</p>
  {:else if !log.length}
    <p>No answers yet. <a href="/">Pick an exam</a> and your progress will show up here.</p>
  {:else if indexFailed}
    <p>Couldn't load the question details for your answers. Reload the page to try again.</p>
  {:else}
    {#if extent}
      <Slider label="Time range: drag either end, anywhere from your first answer to your last"
        min={extent.from} max={extent.to} {step} bind:value={() => [lo, hi], ([a, b]) => { lo = a; hi = b }}
        text={`${Number.isFinite(window_.from) ? when(span.from) : "First answer"} – ${Number.isFinite(window_.to) ? when(span.to) : "latest"}`} />
    {/if}
    <div class="cluster">
      <Stat value={stats.answered} label="answers" />
      <Stat value={stats.percent === null ? "–" : `${stats.percent}%`} label="correct" />
      <Stat value={`${stats.distinct}/${stats.inScope}`} label={`questions in scope answered (${stats.coverage ?? 0}%)`} />
    </div>
    {#if prep}
      <section class="stack" aria-labelledby="prep">
        <div class="cluster">
          <Stat value={`${prep.score}%`} label="preparedness" />
        </div>
        <h2 id="prep">Preparedness by domain</h2>
        <p><small>Each domain's accuracy on your latest answer to each question, scaled down until you have answered {FULL_CONFIDENCE} of its questions, then weighted by its share of the exam.</small></p>
        <div class="scroll"><table>
          <thead><tr><th>Domain</th><th>Weight</th><th>Answered</th><th>Accuracy</th><th>Readiness</th></tr></thead>
          <tbody>
            {#each prep.domains as d}
              <tr>
                <td>{d.label}</td>
                <td>{Math.round((d.questions / prep.domains.reduce((n, r) => n + r.questions, 0)) * 100)}%</td>
                <td>{d.answered}/{d.questions}</td>
                <td>{d.accuracy === null ? "–" : `${d.accuracy}%`}</td>
                <td><span class="bar" style:--value={`${d.score}%`}></span> {d.score}%</td>
              </tr>
            {/each}
          </tbody>
        </table></div>
      </section>
    {:else if examRows.length}
      <h2>Preparedness by exam</h2>
      <div class="scroll"><table>
        <thead><tr><th>Exam</th><th>Answers</th><th>Readiness</th></tr></thead>
        <tbody>
          {#each examRows as e}
            <tr>
              <td><a href={`?scope=${e.value}`} onclick={ev => { ev.preventDefault(); scope = e.value }}>{e.label}</a></td>
              <td>{e.answers.length}</td>
              <td><span class="bar" style:--value={`${e.score}%`}></span> {e.score}%</td>
            </tr>
          {/each}
        </tbody>
      </table></div>
    {/if}

    {#if shown.length}
      <h2>Accuracy trend</h2>
      <TimeChart {data} last={ROLLING_WINDOW} />
    {:else}
      <p>No answers in this scope and time range.</p>
    {/if}

    {#if recent.length}
      <h2>Recent answers</h2>
      <div class="scroll"><table>
        <thead><tr><th>When</th><th>Quiz</th><th>Objective</th><th>Question</th><th>Result</th></tr></thead>
        <tbody>
          {#each recent as a}
            <tr class={a.correct ? "ok" : "bad"}>
              <td>{new Date(a.answered_at).toLocaleString()}</td>
              <td>{#if quizOf(a)}{@const q = quizOf(a)!}<a href={q.href}>{q.title}</a>{/if}</td>
              <td>{(details[a.question_id]?.objectives ?? []).join(", ")}</td>
              <td>{meta.questions[a.question_id] ? (details[a.question_id]?.text ?? "…") : "(question no longer exists)"}</td>
              <td><MorphIcon icon={a.correct ? Check : X} size="1.25em" label={a.correct ? "Correct" : "Wrong"} /></td>
            </tr>
          {/each}
        </tbody>
      </table></div>
    {/if}
  {/if}
</div>

<style>
  /* A thin readiness bar in the first chart color; the number beside it carries the value in text. */
  .bar { display: inline-block; vertical-align: middle; inline-size: 8em; block-size: 0.6em; border-radius: 4px; background: linear-gradient(to right, var(--chart-1, var(--color-accent, currentColor)) var(--value), color-mix(in oklab, currentColor 12%, transparent) var(--value)); }
</style>
