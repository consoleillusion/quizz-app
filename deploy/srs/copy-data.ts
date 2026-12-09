// Runs inside the tools container, in a pod with a temporary sqld (no token) on the sqld-data volume.
// Copies sqld's database file to /data/srs.db for the SRS server, then checks every table's row count
// in the copy against what sqld itself serves. On any difference it deletes the copy and fails.
//   bun /w/copy-data.ts     (sqld-data mounted at /sqld, srs-data at /data)
import { Database } from "bun:sqlite"
import { chownSync, existsSync, rmSync } from "node:fs"

const SQLD = process.env.SQLD_URL ?? "http://127.0.0.1:8080"
const SQLD_DIR = process.env.SQLD_DIR ?? "/sqld"
const TARGET = process.env.TARGET ?? "/data/srs.db"
const SRS_UID = 10001 // the user the srs image runs as

async function waitReady(): Promise<void> {
  // Purpose: wait up to 60s for the temporary sqld to answer
  for (let i = 0; i < 60; i++) {
    if (await fetch(`${SQLD}/health`).then(r => r.ok, () => false)) return
    await Bun.sleep(1000)
  }
  throw new Error("sqld did not start")
}

async function sqldQuery(sql: string): Promise<unknown[][]> {
  // Purpose: run one statement on sqld over its HTTP API and return the rows as arrays of values
  const response = await fetch(`${SQLD}/v2/pipeline`, {
    method: "POST",
    body: JSON.stringify({ requests: [{ type: "execute", stmt: { sql } }, { type: "close" }] }),
  })
  const body: any = await response.json()
  const result = body.results?.[0]
  if (!response.ok || result?.type !== "ok") throw new Error(`sqld: ${JSON.stringify(result?.error ?? body)}`)
  return result.response.result.rows.map((row: { value: unknown }[]) => row.map(cell => cell.value))
}

function sqldFile(): string {
  // Purpose: find sqld's database file in the mounted volume
  const found = [...new Bun.Glob("**/dbs/default/data").scanSync({ cwd: SQLD_DIR, absolute: true })]
  if (found.length !== 1) throw new Error(`expected one sqld database file, found ${found.length}`)
  return found[0]
}

async function main(): Promise<void> {
  // Purpose: copy the database and check it table by table
  if (existsSync(TARGET)) throw new Error(`${TARGET} already exists`)
  await waitReady()
  const tables = (await sqldQuery("select name from sqlite_schema where type='table' and name not like 'sqlite_%' order by name")).map(([name]) => String(name))
  const expected = new Map<string, number>()
  for (const table of tables) expected.set(table, Number((await sqldQuery(`select count(*) from "${table}"`))[0][0]))

  new Database(sqldFile()).exec(`VACUUM INTO '${TARGET}'`)
  const copy = new Database(TARGET)
  copy.exec("PRAGMA journal_mode=WAL")
  let ok = (copy.query("PRAGMA integrity_check").get() as { integrity_check: string }).integrity_check === "ok"
  for (const [table, count] of expected) {
    const got = (copy.query(`select count(*) n from "${table}"`).get() as { n: number }).n
    console.log(`  ${table.padEnd(28)} sqld=${count} copy=${got}`)
    if (got !== count) ok = false
  }
  copy.close()
  if (!ok) {
    for (const suffix of ["", "-wal", "-shm"]) rmSync(TARGET + suffix, { force: true })
    throw new Error("the copy does not match sqld; it was deleted")
  }
  for (const suffix of ["", "-wal", "-shm"]) if (existsSync(TARGET + suffix) && process.getuid?.() === 0) chownSync(TARGET + suffix, SRS_UID, SRS_UID)
}

await main()
