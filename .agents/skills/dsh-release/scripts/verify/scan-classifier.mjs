// scan-classifier.mjs [--days=14] - READ-ONLY: how often did the product-set whole-product classifier fail with "invalid classification JSON", per day, across ALL tenants.
// Counts per-original classification results found in each tenant's product_jobs.json (cloud[stem].classification).
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const days = Number((process.argv.find(a => a.startsWith('--days=')) ?? '--days=14').slice(7))
const ROOT = 'D:/hyk_sort/dsh-lan/tenants'
const since = Date.now() - days * 86400_000
const byDay = new Map(), reasons = new Map()
for (const t of readdirSync(ROOT)) {
  const f = join(ROOT, t, 'storages', 'product_jobs.json')
  if (!existsSync(f)) continue
  let jobs
  try { jobs = Object.values(JSON.parse(readFileSync(f, 'utf8'))?.tables?.jobs ?? {}) } catch { continue }
  for (const r of jobs) {
    if (typeof r.startedAt !== 'number' || r.startedAt < since) continue
    // local (UTC+8) calendar day + half-day bucket, so the 2026-10-20 cut-over is visible
    const d = new Date(r.startedAt + 8 * 3600_000).toISOString().slice(0, 13).replace('T', ' ')
    for (const c of Object.values(r.cloud ?? {})) {
      const cl = c?.classification
      if (!cl) continue
      const row = byDay.get(d) ?? { total: 0, unknown: 0, badJson: 0, tenants: new Set() }
      row.total++; row.tenants.add(t)
      if (cl.kind === 'unknown') row.unknown++
      if (/invalid classification JSON/i.test(cl.reason ?? '')) { row.badJson++; const k = String(cl.reason).slice(0, 110); reasons.set(k, (reasons.get(k) ?? 0) + 1) }
      byDay.set(d, row)
    }
  }
}
const ascii = s => String(s).replace(/[^\x20-\x7E]/g, '?')
console.log('hour(UTC+8)      classified  unknown  badJson  tenants')
for (const [d, r] of [...byDay].sort()) console.log(`${d}h  ${String(r.total).padStart(10)} ${String(r.unknown).padStart(8)} ${String(r.badJson).padStart(8)}  ${[...r.tenants].join(',')}`)
console.log('--- distinct reasons'); for (const [k, n] of reasons) console.log(n + 'x ' + ascii(k))
