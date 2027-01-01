<script lang="ts">
// The question player: a running list of questions that grows while it is played (Exam.svelte appends more in the
// background), with navigation, option shuffling, saving answers, feedback and problem reports.
// Runs client-only (client:only) because shuffles and IndexedDB are browser-side.

import { CircleCheck, CircleX } from "lucide"
import { MorphIcon } from "morphicons/svelte"
import Button from "wacss/components/Button/Button.svelte"
import Notice from "wacss/components/Notice/Notice.svelte"
import Select from "wacss/components/Select/Select.svelte"
import { grade } from "../lib/grade.ts"
import { type AnswerRecord, saveAnswer } from "../lib/progress.ts"
import { number } from "../lib/tags.ts"
import Match from "./questions/Match.svelte"
import Multichoice from "./questions/Multichoice.svelte"
import Multiselect from "./questions/Multiselect.svelte"
import Open from "./questions/Open.svelte"
import Order from "./questions/Order.svelte"
import Slotfill from "./questions/Slotfill.svelte"
import Report from "./Report.svelte"

// exam: {id, name, title}; answers are saved with the exam's id. questions: the served questions, in order; the
// same question can appear twice. onanswer: called with each answer record and its position in the list.
let { exam, questions, onanswer }: {
  exam: { id: string, name: string, title: string }
  questions: any[]
  onanswer?: (record: AnswerRecord, slot: number) => void
} = $props()

const components: Record<string, any> = {
  multichoice: Multichoice,
  multiselect: Multiselect,
  match: Match,
  order: Order,
  slotfill: Slotfill,
  open: Open,
}
const typeLabels: Record<string, string> = {
  multichoice: "Single choice",
  multiselect: "Multiple choice",
  match: "Matching",
  order: "Ordering",
  slotfill: "Fill the gaps",
  open: "Short answer",
}

// Per position in the list: the option order shown (a plain cache, filled as each question is first shown), and the
// answer given.
const displays: (number[] | undefined)[] = []
let answers: (AnswerRecord | undefined)[] = $state([])
let pos = $state(0)
let reportOpen = $state(false)
let reportSent = $state(false)

const q = $derived(questions[pos])
const saved = $derived(answers[pos])
const answered = $derived(answers.filter(Boolean).length)
const correct = $derived(answers.filter(a => a?.correct).length)
const objective = $derived(
  number((q?.tags ?? []).find((t: any) => t.type === "objective" && t.name.startsWith(`${exam.name}:`)))
)

function shuffled(n: number) {
  // Purpose: the indexes 0..n-1 in Fisher-Yates shuffled order
  const a = Array.from({ length: n }, (_, i) => i)
  for (let k = a.length - 1; k > 0; k--) {
    const r = Math.floor(Math.random() * (k + 1))
    ;[a[k], a[r]] = [a[r], a[k]]
  }
  return a
}

function display(i: number) {
  // Purpose: the option order for position i, shuffled the first time it is shown and kept after that
  if (!(i in displays)) {
    const list = questions[i].options ?? questions[i].responses
    displays[i] = list ? shuffled(list.length) : undefined
  }
  return displays[i]
}

$effect(() => {
  // Purpose: close and clear the report form when the question changes
  pos
  reportOpen = false
  reportSent = false
})

async function submit(answer: any[]) {
  // Purpose: grade the current question's answer, then keep and persist it
  const { correct, points } = grade(q, answer)
  const record = {
    quiz_id: exam.id,
    question_type: q.type,
    question_id: q.id,
    answer,
    points,
    correct,
    answered_at: new Date().toISOString(),
  }
  answers[pos] = record
  onanswer?.(record, pos)
  await saveAnswer($state.snapshot(record))
}

function go(to: number) {
  // Purpose: move to a position in the list, clamped to the questions served so far
  pos = Math.max(0, Math.min(questions.length - 1, to))
  document.getElementById("question")?.scrollIntoView({ block: "nearest" })
}

function onkey(event: KeyboardEvent) {
  // Purpose: arrow keys move between questions unless focus is in a form control
  if ((event.target as HTMLElement).closest("input, select, textarea")) return
  if (event.key === "ArrowRight") go(pos + 1)
  if (event.key === "ArrowLeft") go(pos - 1)
}

function marker(i: number) {
  // Purpose: status prefix for a question in the jump list
  const a = answers[i]
  return a ? (a.correct ? "✓" : "✗") : " "
}
</script>

<svelte:window onkeydown={onkey} />

{#snippet actions()}
  {#if !reportOpen && !reportSent}
    <span class="push-end"><Button variant="tertiary" label="⚑ Report a problem" onclick={() => (reportOpen = true)} /></span>
  {/if}
{/snippet}

{#if q}
  <div class="stack">
    <div class="cluster" role="group" aria-label="Question navigation">
      <Button label="← Previous" onclick={() => go(pos - 1)} disabled={pos === 0} />
      <Select aria-label="Jump to question" value={String(pos)} onchange={v => go(Number(v))}
        options={questions.map((_, i) => ({ value: String(i), label: `${marker(i)} Q${i + 1}` }))} />
      <Button label="Next →" onclick={() => go(pos + 1)} disabled={pos === questions.length - 1} />
      {#if answered}<small>{correct} right of {answered} answered</small>{/if}
    </div>

    <article id="question" class="stack question" aria-live="polite">
        <small>{exam.title} · {typeLabels[q.type]}{#if objective} · <a href={`?objective=${objective}`} title={`Practise only objective ${objective}`}>Objective {objective}</a>{/if}</small>
        <div>{@html q.html.text}</div>
        {#if q.exhibit && q.type !== "slotfill"}<pre>{q.exhibit}</pre>{/if}
        {#key pos}
          {@const Component = components[q.type]}
          <Component {q} display={display(pos)} {saved} onsubmit={submit} {actions} />
        {/key}
        <Report questionId={q.id} bind:open={reportOpen} bind:sent={reportSent} />
        {#if saved}
          <Notice variant={saved.correct ? "positive" : "danger"}>
            <strong><MorphIcon icon={saved.correct ? CircleCheck : CircleX} size="1.25em" /> {saved.correct ? "Correct." : "Not quite."}</strong>
            {#if q.html.explanation}{@html q.html.explanation}{/if}
          </Notice>
          {#if pos < questions.length - 1}<div class="cluster"><Button variant="primary" label="Next question →" onclick={() => go(pos + 1)} /></div>{/if}
        {/if}
    </article>
  </div>
{/if}
