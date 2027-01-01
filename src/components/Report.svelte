<script lang="ts">
// The form for reporting a problem with one question: a reason and an optional comment, sent to the SRS report
// table. The button that opens it sits beside "Check answer" (Quiz.svelte), so `open` and `sent` are bound there.

import Button from "wacss/components/Button/Button.svelte"
import Notice from "wacss/components/Notice/Notice.svelte"
import Select from "wacss/components/Select/Select.svelte"
import TextArea from "wacss/components/TextArea/TextArea.svelte"
import { MAX_COMMENT, REASONS, type Reason, sendReport } from "../lib/report.ts"

let { questionId, open = $bindable(false), sent = $bindable(false) }: { questionId: string, open?: boolean, sent?: boolean } = $props()

let reason = $state<Reason>(REASONS[0])
let comment = $state("")
let status = $state<"idle" | "sending" | "failed">("idle")

$effect(() => {
  // Purpose: start each question with an empty form
  questionId
  comment = ""
  status = "idle"
})

const submit = async (event: SubmitEvent) => {
  // Purpose: send the report and say whether it arrived
  event.preventDefault()
  status = "sending"
  try {
    await sendReport(questionId, reason, comment)
    sent = true
    open = false
  } catch {
    status = "failed"
  }
}
</script>

{#if sent}
  <Notice variant="positive" role="status" text="Thanks, your report was sent." />
{:else if open}
  <form class="stack" onsubmit={submit}>
    <Select label="What's wrong?" bind:value={reason} options={[...REASONS].map(r => ({ value: r, label: r[0].toUpperCase() + r.slice(1) }))} />
    <TextArea label="Details (optional)" bind:value={comment} rows={3} maxlength={MAX_COMMENT} />
    {#if status === "failed"}<Notice variant="danger" role="alert" text="The report couldn't be sent. Try again." />{/if}
    <div class="cluster">
      <Button type="submit" variant="primary" label="Send report" disabled={status === "sending"} />
      <Button variant="tertiary" label="Cancel" onclick={() => (open = false)} />
    </div>
  </form>
{/if}
