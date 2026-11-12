// scan-product-jobs.mjs [--hours=24] [--release=<ISO time>] - READ-ONLY failure-rate summary of the product-set (shangpin taotu) jobs.
// Reads tenants\<t>\storages\product_jobs.json. Schema (from packages/media/product-pipeline/src/product-jobs.ts):
//   {unit:{name,version}, tables:{jobs:{<id>:{startedAt(epoch ms), status, settled:{overall,error,branches[]}, detail}}}}
// "failed" = status==='failed' || settled.overall==='failed'. status 'killed' / overall 'cancelled' is a user cancel, not a failure.
// With --release the window is split into before/after the release so the two rates can be compared. Prints no image/prompt content,
// only counts and truncated failure reasons. ASCII output, last line = RESULT (FAIL only if a file does not match the schema).
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const DATA = process.env.DSH_GATEWAY_DATA || 'D:\\hyk_sort\\dsh-lan'
const arg = k => process.argv.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3)
const hours = Number(arg('hours') ?? 24)
const releaseAt = arg('release') ? new Date(arg('release')).getTime() : null
if (Number.isNaN(hours) || (arg('release') && Number.isNaN(releaseAt))) { console.log('bad --hours / --release value'); process.exit(2) }
const now = Date.now()
const from = now - hours * 3600e3
const ascii = s => String(s ?? '').replace(/[\r\n]+/g, ' ').replace(/[^\x20-\x7E]/g, '?').slice(0, 80)

const total = { before: { n: 0, failed: 0, partial: 0 }, after: { n: 0, failed: 0, partial: 0 } }
const reasons = new Map()
const rawReasons = new Map()
const schemaProblems = []
let filesRead = 0, rowsAll = 0

for (const t of readdirSync(join(DATA, 'tenants'), { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort()) {
  const file = join(DATA, 'tenants', t, 'storages', 'product_jobs.json')
  if (!existsSync(file)) continue
  let doc
  try { doc = JSON.parse(readFileSync(file, 'utf8')) } catch (_error) { schemaProblems.push(`${t}: not valid JSON`); continue }
  const jobs = doc?.tables?.jobs
  if (!jobs || typeof jobs !== 'object') { schemaProblems.push(`${t}: no tables.jobs (unit=${ascii(doc?.unit?.name)} v${ascii(doc?.unit?.version)})`); continue }
  filesRead++
  const rows = Object.values(jobs)
  rowsAll += rows.length
  const bad = rows.filter(r => typeof r?.startedAt !== 'number' || typeof r?.status !== 'string')
  if (bad.length) schemaProblems.push(`${t}: ${bad.length}/${rows.length} job rows lack numeric startedAt or string status`)
  const mine = { n: 0, failed: 0 }
  for (const r of rows) {
    if (typeof r?.startedAt !== 'number' || r.startedAt < from) continue
    const bucket = releaseAt !== null && r.startedAt < releaseAt ? total.before : total.after
    bucket.n++; mine.n++
    if (r.status === 'failed' || r.settled?.overall === 'failed') {
      bucket.failed++; mine.failed++
      const why = ascii(r.settled?.error ?? r.detail ?? 'unknown')
      reasons.set(why, (reasons.get(why) ?? 0) + 1)
      const raw = String(r.settled?.error ?? r.detail ?? 'unknown').replace(/[\r\n]+/g, ' ').slice(0, 200)
      const prev = rawReasons.get(raw) ?? { n: 0, tenants: new Set(), last: 0 }
      prev.n++; prev.tenants.add(t); prev.last = Math.max(prev.last, r.startedAt)
      rawReasons.set(raw, prev)
    } else if (r.settled?.overall === 'partial-success') bucket.partial++
  }
  if (mine.n) console.log(`  ${t.padEnd(14)} jobs=${mine.n} failed=${mine.failed}`)
}

const pct = b => b.n ? `${(100 * b.failed / b.n).toFixed(0)}%` : 'n/a'
console.log(`files read: ${filesRead}, job rows in files: ${rowsAll}, window: last ${hours}h`)
if (releaseAt !== null) {
  console.log(`before release: jobs=${total.before.n} failed=${total.before.failed} (${pct(total.before)}) partial=${total.before.partial}`)
  console.log(`after  release: jobs=${total.after.n} failed=${total.after.failed} (${pct(total.after)}) partial=${total.after.partial}`)
} else {
  console.log(`jobs=${total.after.n} failed=${total.after.failed} (${pct(total.after)}) partial=${total.after.partial}`)
}
if (reasons.size) {
  console.log('top failure reasons (truncated):')
  for (const [why, n] of [...reasons].sort((a, b) => b[1] - a[1]).slice(0, 5)) console.log(`  ${n}x  ${why}`)
}
// Heuristic, tune freely: flag when the post-release rate is clearly worse than before (needs >=3 post-release jobs).
if (releaseAt !== null && total.after.n >= 3 && total.before.n > 0) {
  const a = total.after.failed / total.after.n, b = total.before.failed / total.before.n
  if (a - b >= 0.3) console.log(`WARN  failure rate rose from ${pct(total.before)} to ${pct(total.after)} after the release`)
}
if (arg('out')) {
  // full-fidelity reasons for a human to read after scp (the SSH console mangles Chinese)
  const lines = [...rawReasons].sort((a, b) => b[1].n - a[1].n).map(([why, v]) =>
    `${v.n}x\t${[...v.tenants].join(',')}\tlast=${new Date(v.last).toISOString()}\t${why}`)
  writeFileSync(arg('out'), lines.join('\n') + '\n', 'utf8')
  console.log(`full reasons written to ${arg('out')}`)
}
for (const p of schemaProblems) console.log('FAIL  schema: ' + p)
if (filesRead === 0 && schemaProblems.length === 0) console.log('NOTE  no product_jobs.json files found under tenants\\*\\storages')
console.log('RESULT: ' + (schemaProblems.length === 0 ? 'PASS' : `FAIL (${schemaProblems.length})`))
process.exit(schemaProblems.length === 0 ? 0 : 1)
