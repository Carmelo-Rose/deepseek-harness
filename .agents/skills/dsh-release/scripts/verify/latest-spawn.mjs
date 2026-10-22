// latest-spawn.mjs [--since=<ISO>] - READ-ONLY: for every tenant, look ONLY at the log section after the LAST
// "=== <ISO> spawn on port N ===" marker, and report error lines / "did not activate" warnings in it.
// Reason: gateway-backend.log keeps history across spawns; matching the whole file (or its mtime) reports old errors as new.
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
const DATA = process.env.DSH_GATEWAY_DATA || 'D:\\hyk_sort\\dsh-lan'
const sinceArg = process.argv.find(a => a.startsWith('--since='))?.slice(8)
const since = sinceArg ? new Date(sinceArg).getTime() : null
const BAD = /ERR_MODULE_NOT_FOUND|startup failed|missed the module|NO_ADAPTER|InvalidSubscription|failed to import|did not activate|ValidationError|Cannot find package/
const ascii = s => s.replace(/[^\x20-\x7E]/g, '?')
let fails = 0, spawnedSince = 0, clean = 0, history = 0
for (const t of readdirSync(join(DATA, 'tenants'), { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort()) {
  const f = join(DATA, 'tenants', t, 'gateway-backend.log')
  if (!existsSync(f)) { console.log(`INFO  ${t}: no backend log`); continue }
  const text = readFileSync(f, 'utf8')
  const marks = [...text.matchAll(/^=== (\S+) spawn on port (\d+) ===/gm)]
  if (marks.length === 0) { console.log(`INFO  ${t}: no spawn marker`); continue }
  const last = marks[marks.length - 1]
  const at = new Date(last[1]).getTime()
  const section = text.slice(last.index + last[0].length)
  const bad = section.split(/\r?\n/).filter(l => BAD.test(l))
  const fresh = since !== null ? at >= since : false
  if (fresh) spawnedSince++
  if (bad.length) {
    if (fresh) { fails++; console.log(`FAIL  ${t}: latest spawn ${last[1]} has ${bad.length} error line(s): ${ascii(bad[0].trim().slice(0, 140))}`) }
    else { history++; console.log(`WARN  ${t}: latest spawn ${last[1]} (before --since) has ${bad.length} error line(s): ${ascii(bad[0].trim().slice(0, 100))}`) }
  } else { clean++; console.log(`PASS  ${t}: latest spawn ${last[1]}${fresh ? ' (since release)' : ''} clean`) }
}
console.log(`tenants with a spawn since --since: ${spawnedSince}; clean: ${clean}; FAIL: ${fails}; WARN(history): ${history}`)
console.log(`RESULT: ${fails ? `FAIL (${fails})` : 'PASS'}`)
process.exitCode = fails ? 1 : 0
