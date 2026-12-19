// pset-inspect.mjs <sinceEpochMs> [--out=file] - READ-ONLY: dump the newest jalen product job rows without prompts/manifests (ascii-escaped, or UTF-8 to --out).
import { readFileSync, writeFileSync } from 'node:fs'
const since = Number(process.argv[2] ?? 0)
const outArg = process.argv.find(a => a.startsWith('--out='))?.slice(6)
const FILE = 'D:/hyk_sort/dsh-lan/tenants/jalen/storages/product_jobs.json'
const ascii = s => String(s).replace(/[\r\n]+/g, ' ').replace(/[^\x20-\x7E]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
const skip = new Set(['prompt', 'sourceManifest', 'cloudConfig', 'stagingRoot', 'sourceRoot', 'detailRoot', 'owner'])
const rows = Object.values(JSON.parse(readFileSync(FILE, 'utf8'))?.tables?.jobs ?? {}).filter(r => typeof r.startedAt === 'number' && r.startedAt >= since)
const text = rows.map(r => JSON.stringify(r, (k, v) => {
  if (skip.has(k)) return undefined
  if (typeof v === 'string' && v.length > 400) return v.slice(0, 400) + '...'
  return v
}, 1)).join('\n')
if (outArg) { writeFileSync(outArg, text, 'utf8'); console.log('wrote ' + outArg + ' (' + text.length + ' chars)') } else console.log(ascii(text).slice(0, 8000))
