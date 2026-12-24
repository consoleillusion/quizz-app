import { expect, test } from "bun:test"
import { mapLimited } from "./exams.ts"

test("mapLimited keeps order and never exceeds the limit", async () => {
  let active = 0, peak = 0
  const out = await mapLimited([5, 1, 4, 2, 3, 0, 6], 3, async n => {
    active++; peak = Math.max(peak, active)
    await new Promise(r => setTimeout(r, n))
    active--
    return n * 10
  })
  expect(out).toEqual([50, 10, 40, 20, 30, 0, 60])
  expect(peak).toBe(3)
})

test("mapLimited handles an empty list", async () => {
  expect(await mapLimited([], 6, async () => 1)).toEqual([])
})
