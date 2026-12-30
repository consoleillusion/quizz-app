import { expect, test } from "bun:test"
import { withRendering } from "./catalog.ts"
import { answerLines, byDomain, domainOf, type Objective, objectivesOf } from "./objectives.ts"

const objective = (name: string, questions = 1): Objective => ({ id: name, type: "objective", name, description: "", questions })

test("objectivesOf keeps one exam's objectives with questions, in numeric order", () => {
  const all = [objective("x:1:2.10"), objective("x:1:2.9"), objective("x:10:1.1"), objective("x:1:1.1", 0), objective("x:1:1.2")]
  expect(objectivesOf(all, "x:1").map(o => o.name)).toEqual(["x:1:1.2", "x:1:2.9", "x:1:2.10"])
})

test("objectives fall under the domain with the same major number", () => {
  const domains = [{ name: "x:1:1.0" }, { name: "x:1:2.0" }, { name: "x:1:3.0" }]
  const objectives = [objective("x:1:1.1"), objective("x:1:2.1"), objective("x:1:2.12")]
  expect(byDomain(domains, objectives).map(d => [d.name, d.objectives.map(o => o.name)])).toEqual([
    ["x:1:1.0", ["x:1:1.1"]],
    ["x:1:2.0", ["x:1:2.1", "x:1:2.12"]],
  ])
  expect(domainOf(domains, objective("x:1:2.12"))?.name).toBe("x:1:2.0")
})

test("answerLines gives the correct answer of each question type", () => {
  const q = (fields: any) => withRendering({ text: "?", ...fields })
  expect(answerLines(q({ type: "multichoice", options: [{ text: "a", points: 0 }, { text: "`b`", points: 1 }] })))
    .toEqual(["<code>b</code>"])
  expect(answerLines(q({ type: "multiselect", options: [{ text: "a", points: 1 }, { text: "b", points: 0 }, { text: "c", points: 1 }] })))
    .toEqual(["a", "c"])
  expect(answerLines(q({ type: "match", prompts: ["requests", "ncclient"], responses: ["NETCONF", "REST"], answer: [1, 0] })))
    .toEqual(["requests → REST", "ncclient → NETCONF"])
  expect(answerLines(q({ type: "order", items: ["check", "get", "patch"], answer: [1, 2, 0] })))
    .toEqual(["get", "patch", "check"])
  expect(answerLines(q({ type: "slotfill", tokens: [], gaps: [{ accepted_tokens: ["a<b"] }, { accepted_tokens: ["x", "y"] }] })))
    .toEqual(["⟦1⟧ <code>a&lt;b</code>", "⟦2⟧ <code>x</code> or <code>y</code>"])
  expect(answerLines(q({ type: "open", answers: ["443", "<https>"] }))).toEqual(["443 or &lt;https&gt;"])
})
