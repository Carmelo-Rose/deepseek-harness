// pset-watch.mjs <sinceEpochMs> <maxMinutes> - READ-ONLY watcher for jalen's product-set jobs started at/after <sinceEpochMs>.
// Prints a line whenever a job's status/overall changes; exits 0 when all such jobs are completed, 1 if any failed/killed, 2 when the time cap is hit.
import { readFileSync } from 'node:fs'

const [sinceArg, minArg] = process.argv.slice(2)
const since = Number(sinceArg), maxMs = Number(minArg || 8) * 60_000
const FILE = 'D:/hyk_sort/dsh-lan/tenants/jalen/storages/product_jobs.json'
const ascii = s => String(s ?? '').replace(/[\r\n]+/g, ' ').replace(/[^\x20-\x7E]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')).slice(0, 220)
const rows = () => { try { return Object.values(JSON.parse(readFileSync(FILE, 'utf8'))?.tables?.jobs ?? {}).filter(r => typeof r.startedAt === 'number' && r.startedAt >= since) } catch { return [] } }
const sig = r => `${r.status}|${r.settled?.overall ?? '-'}`
const seen = new Map(); const t0 = Date.now()
while (Date.now() - t0 < maxMs) {
  const rs = rows()
  for (const r of rs) if (seen.get(r.id) !== sig(r)) {
    seen.set(r.id, sig(r))
    console.log(`${new Date().toISOString().slice(11, 19)}Z  job ${String(r.id).slice(-8)}  status=${r.status}  overall=${r.settled?.overall ?? '-'}  elapsed=${Math.round((Date.now() - r.startedAt) / 1000)}s`)
  }
  if (rs.length && rs.every(r => ['completed', 'failed', 'killed'].includes(r.status))) {
    for (const r of rs) {
      console.log(`FINAL  job ${String(r.id).slice(-8)} status=${r.status} overall=${r.settled?.overall ?? '-'} error=${ascii(r.settled?.error)} detail=${ascii(r.detail)}`)
      for (const b of r.settled?.branches ?? []) console.log(`  branch ${ascii(b.branch)} status=${ascii(b.status)} failedSources=${ascii(JSON.stringify(b.failedSources ?? []))}`)
    }
    const bad = rs.some(r => r.status !== 'completed' || r.settled?.overall === 'failed')
    console.log('RESULT: ' + (bad ? 'FAIL' : 'PASS'))
    process.exitCode = bad ? 1 : 0
    process.exit(process.exitCode)
  }
  await new Promise(r => setTimeout(r, 15000))
}
console.log(`STILL RUNNING after ${Math.round(maxMs / 60000)} min: ${rows().map(r => `${String(r.id).slice(-8)}=${r.status}`).join(', ') || 'no job row yet'}`)
console.log('RESULT: PENDING')
process.exitCode = 2
