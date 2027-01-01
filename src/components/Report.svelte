<script lang="ts">
// Report a problem with one question: a reason and an optional comment, sent to the SRS report table.

import Button from "wacss/components/Button/Button.svelte"
import Notice from "wacss/components/Notice/Notice.svelte"
import Select from "wacss/components/Select/Select.svelte"
import TextArea from "wacss/components/TextArea/TextArea.svelte"
import { MAX_COMMENT, REASONS, type Reason, sendReport } from "../lib/report.ts"

let { questionId }: { questionId: string } = $props()

let open = $state(false)
let reason = $state<Reason>(REASONS[0])
let comment = $state("")
let status = $state<"idle" | "sending" | "sent" | "failed">("idle")

// A new question starts with a closed, empty form.
$effect(() => {
  // Purpose: reset the form when the question changes
  questionId
  open = false
  comment = ""
  status = "idle"
})

const submit = async (event: SubmitEvent) => {
  // Purpose: send the report and say whether it arrived
  event.preventDefault()
  status = "sending"
  try {
    await sendReport(questionId, reason, comment)
    status = "sent"
    open = false
  } catch {
    status = "failed"
  }
}
</script>

{#if status === "sent"}
  <Notice variant="positive" role="status" text="Thanks, your report was sent." />
{:else if !open}
  <div class="cluster"><Button variant="tertiary" label="⚑ Report a problem" onclick={() => (open = true)} /></div>
{:else}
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
