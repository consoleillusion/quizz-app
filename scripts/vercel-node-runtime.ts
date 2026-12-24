/**
 * Sets every Vercel function in .vercel/output to the Node.js runtime after `astro build`.
 *
 * The Astro Vercel adapter names the runtime after the process running the build, and Vercel's build can run it
 * under Bun even without `--bun`, which gives `bun1.x`. Bun's fetch rejects the SRS server's Let's Encrypt
 * Generation Y certificate chain, while Node verifies it, so the functions must run on Node.
 *
 * @module
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const RUNTIME = "nodejs24.x"
const FUNCTIONS = ".vercel/output/functions"

/**
 * Purpose: every .vc-config.json under a folder, searched recursively.
 */
const configs = (dir: string): string[] =>
  readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? configs(path) : name === ".vc-config.json" ? [path] : []
  })

let changed = 0
try {
  for (const path of configs(FUNCTIONS)) {
    const config = JSON.parse(readFileSync(path, "utf8"))
    if (typeof config.runtime === "string" && config.runtime.startsWith("bun")) {
      console.log(`${path}: runtime ${config.runtime} -> ${RUNTIME}`)
      writeFileSync(path, JSON.stringify({ ...config, runtime: RUNTIME }, null, 2))
      changed++
    }
  }
} catch (error: any) {
  if (error?.code !== "ENOENT") throw error
}
console.log(`vercel-node-runtime: ${changed} function(s) switched to ${RUNTIME}`)
