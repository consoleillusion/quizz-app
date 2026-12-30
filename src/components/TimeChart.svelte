<script lang="ts">
// uPlot trend line: % correct over your last few answers, plotted against answer number so days
// without practice leave no gaps. One series on one 0-100% axis. Resizes with its container.
import { onMount } from "svelte"
import uPlot from "uplot"
import "uplot/dist/uPlot.min.css"

let { data, last } = $props()
let host: HTMLDivElement
let chart: uPlot | undefined

const colors = () => {
  // Purpose: the chart's colors from the page's wacss tokens, read from its own element so they follow the palette and mode
  const style = getComputedStyle(host)
  const faint = (percent: number) => `color-mix(in oklab, ${style.color} ${percent}%, transparent)`
  return {
    // wacss may not define --chart-1; fall back to its accent so the line is never drawn without a color
    line: style.getPropertyValue("--chart-1").trim() || style.getPropertyValue("--color-accent").trim() || style.color,
    axis: style.color,
    grid: faint(15),
  }
}

const when = (ms: number) =>
  // Purpose: an answer's date and time, for the hover readout
  new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })

function options(width: number): uPlot.Options {
  // Purpose: chart options for the current width: one line, a crosshair readout and recessive axes
  const c = colors()
  const axis = { stroke: c.axis, grid: { stroke: c.grid }, ticks: { show: false } }
  return {
    width,
    height: heightFor(width),
    cursor: { points: { size: 8 }, y: false },
    legend: { live: true },
    scales: { x: { time: false }, pct: { range: [0, 100] } },
    series: [
      {
        label: "Answer",
        value: (_u, v) => (v == null ? "–" : `#${v}, ${when(data.at[v - 1])}`),
      },
      {
        label: `Correct, last ${last} answers`,
        scale: "pct",
        stroke: c.line,
        width: 2,
        points: { show: false },
        value: (_u, v) => (v == null ? "–" : `${v}%`),
      },
    ],
    axes: [
      { ...axis, label: "Answers", grid: { show: false } },
      { ...axis, scale: "pct", values: (_u, ticks) => ticks.map(t => `${t}%`) },
    ],
  }
}

const heightFor = (width: number) =>
  // Purpose: chart height that shrinks with the width on phones, up to 280 px (uPlot sizes in pixels)
  Math.round(Math.min(280, Math.max(180, width * 0.5)))

function draw() {
  // Purpose: rebuild the chart for the current data and width
  chart?.destroy()
  chart = new uPlot(options(host.clientWidth), [data.x, data.accuracy], host)
}

$effect(() => {
  // Purpose: redraw whenever the data changes
  void data
  if (host) draw()
})

onMount(() => {
  // Purpose: follow the container's width, and tear the chart down when the component goes away
  const observer = new ResizeObserver(() =>
    chart?.setSize({
      width: host.clientWidth,
      height: heightFor(host.clientWidth),
    })
  )
  observer.observe(host)
  // The palette and mode are attributes on <html>; redraw in the new colors when either changes.
  const recolor = new MutationObserver(draw)
  recolor.observe(document.documentElement, { attributes: true, attributeFilter: ["data-mode", "data-palette"] })
  const system = matchMedia("(prefers-color-scheme: light)")
  system.addEventListener("change", draw)
  return () => {
    observer.disconnect()
    recolor.disconnect()
    system.removeEventListener("change", draw)
    chart?.destroy()
  }
})
</script>

<div bind:this={host} class="chart" role="img" aria-label={`Percent correct over your last ${last} answers, by answer number`}></div>

<style>
  .chart { width: 100%; }
  .chart :global(.u-legend) { font-size: 0.85em; }
</style>
