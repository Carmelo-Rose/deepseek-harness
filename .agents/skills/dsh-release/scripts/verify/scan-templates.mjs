// scan-templates.mjs [--days=30] - READ-ONLY: which workflowId / range did real product-set jobs use, across ALL tenants (colleagues' actual usage).
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const days = Number((process.argv.find(a => a.startsWith('--days=')) ?? '--days=30').slice(7))
const ROOT = 'D:/hyk_sort/dsh-lan/tenants'
const since = Date.now() - days * 86400_000
const tally = new Map()
for (const t of readdirSync(ROOT)) {
  const f = join(ROOT, t, 'storages', 'product_jobs.json')
  if (!existsSync(f)) continue
  let jobs; try { jobs = Object.values(JSON.parse(readFileSync(f, 'utf8'))?.tables?.jobs ?? {}) } catch { continue }
  for (const r of jobs) {
    if (typeof r.startedAt !== 'number' || r.startedAt < since) continue
    const k = `${r.request?.workflowId ?? '(none)'}  range=${r.request?.range ?? '?'}`
    const e = tally.get(k) ?? { jobs: 0, completed: 0, failed: 0, tenants: new Set(), last: 0 }
    e.jobs++; e.tenants.add(t); e.last = Math.max(e.last, r.startedAt)
    if (r.status === 'completed' && r.settled?.overall !== 'failed') e.completed++; else if (r.status === 'failed' || r.settled?.overall === 'failed') e.failed++
    tally.set(k, e)
  }
}
console.log(`product-set jobs in the last ${days} days, by template and range`)
for (const [k, e] of [...tally].sort((a, b) => b[1].jobs - a[1].jobs)) console.log(`${String(e.jobs).padStart(4)} jobs  ok=${e.completed} failed=${e.failed}  tenants=${[...e.tenants].join(',')}  last=${new Date(e.last + 8 * 3600_000).toISOString().slice(0, 16)}(UTC+8)  ${k}`)
