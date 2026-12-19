// scan-tenants.mjs [--since=<ISO time>] - READ-ONLY invariant scan of every tenant's web profile patch + startup log.
// --expect-default-model=<tenant>:<provider>:<model> verifies a known tenant override against its exact coordinates.
// Never prints values from runtime.env or .credentials.yaml (names / line numbers only). ASCII output, last line = RESULT.
// --since: only gateway-backend.log files written at/after this time count as "restarted since the release" (FAIL on error
// lines); older logs are reported as WARN history. Without --since every log finding is a WARN.
import { readFileSync, readdirSync, existsSync, statSync, openSync, readSync, closeSync } from 'node:fs'
import { join } from 'node:path'

const DATA = process.env.DSH_GATEWAY_DATA || 'D:\\hyk_sort\\dsh-lan'
const sinceArg = process.argv.find(a => a.startsWith('--since='))?.slice(8)
const since = sinceArg ? new Date(sinceArg).getTime() : null
if (sinceArg && Number.isNaN(since)) { console.log('bad --since value'); process.exit(2) }

const modelOverrides = new Map()
for (const arg of process.argv.slice(2)) {
  if (!arg.startsWith('--expect-default-model=')) continue
  const match = /^--expect-default-model=([\w-]+):([\w.-]+):([\w.-]+)$/.exec(arg)
  if (!match || modelOverrides.has(match[1])) {
    console.log('expected one --expect-default-model=<tenant>:<provider>:<model> per tenant')
    process.exit(2)
  }
  const [, tenant, provider, model] = match
  modelOverrides.set(tenant, { provider, model })
}

const ascii = s => String(s).replace(/[^\x20-\x7E]/g, '?')
const envNames = new Set(readFileSync(join(DATA, 'config', 'runtime.env'), 'utf8').split(/\r?\n/)
  .map(l => l.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/)?.[1]).filter(Boolean))

const ARK = /\bark\b|\bARK_|volces|doubao/i
const LOG_BAD = /ERR_MODULE_NOT_FOUND|startup failed|missed the module|Cannot read properties|NO_ADAPTER|InvalidSubscription/

// drop full-line comments and trailing " # ..." comments
const stripComments = text => text.split(/\r?\n/).filter(l => !/^\s*#/.test(l)).map(l => l.replace(/\s+#.*$/, '')).join('\n')
const field = (chunk, key) => {
  const m = chunk.match(new RegExp('^\\s+' + key + ':\\s*(.+?)\\s*$', 'm'))
  return m ? m[1].replace(/^["']|["']$/g, '') : null
}
function entries(patchText) {
  return stripComments(patchText).split(/^(?=- id:)/m).filter(c => /^- id:/.test(c)).map(c => ({
    id: c.match(/^- id:\s*(\S+)/)[1],
    text: c,
    disabled: /^\s+disabled:\s*true\b/m.test(c),
  }))
}
function tailText(file, maxBytes = 4_000_000) {
  const size = statSync(file).size
  const fd = openSync(file, 'r')
  try {
    const len = Math.min(size, maxBytes)
    const buf = Buffer.alloc(len)
    readSync(fd, buf, 0, len, size - len)
    return buf.toString('utf8')
  } finally { closeSync(fd) }
}

function scanTenant(dir, expectedModel) {
  const r = { fails: [], warns: [], infos: [] }
  const patchFile = join(dir, 'profiles', 'web', 'cordis.patch.yml')
  if (!existsSync(patchFile)) { r.fails.push('no profiles/web/cordis.patch.yml'); return r }
  const raw = readFileSync(patchFile, 'utf8')
  const es = entries(raw)
  if (es.length === 0) r.fails.push('patch has no entries')
  if (expectedModel && !es.some(e => e.id === 'agent-default-model')) r.fails.push('expected tenant model override is missing')

  // stale Ark / Volcengine references in live (non-comment) lines
  stripComments(raw).split('\n').forEach((l, i) => { if (ARK.test(l)) r.fails.push(`patch mentions ark/volces/doubao (non-comment line ${i + 1})`) })

  for (const e of es) {
    if (e.id === 'llm-deepseek' && e.disabled) r.fails.push('llm-deepseek is disabled (chat would hit NO_ADAPTER)')
    if (e.id === 'agent-default-model') {
      const p = field(e.text, 'provider')
      if (expectedModel) {
        const model = field(e.text, 'model')
        if (e.disabled || p !== expectedModel.provider || model !== expectedModel.model) {
          r.fails.push(`default model is ${ascii(p)}/${ascii(model)} (expected enabled ${expectedModel.provider}/${expectedModel.model})`)
        } else {
          r.infos.push(`confirmed tenant default model: ${expectedModel.provider}/${expectedModel.model}`)
        }
      } else if (p && p !== 'deepseek-official') {
        r.fails.push(`agent-default-model.provider = ${ascii(p)} (expected deepseek-official)`)
      }
    }
    if (e.id === 'connection' && !e.disabled) {
      if (/webRuntime/.test(e.text)) r.fails.push('connection entry injects webRuntime (startup dies; must be webStartup)')
    }
    if (e.id === 'tool-image-to-prompt' || e.id === 'tool-video-to-prompt') {
      if (e.disabled) { r.warns.push(`${e.id} disabled`); continue }
      const base = field(e.text, 'baseUrl'); const keyEnv = field(e.text, 'apiKeyEnv'); const model = field(e.text, 'model')
      if (!base || !/^https:\/\/dashscope\.aliyuncs\.com\//.test(base)) r.fails.push(`${e.id}.baseUrl is not DashScope`)
      if (!keyEnv) r.fails.push(`${e.id}.apiKeyEnv missing`)
      else if (!envNames.has(keyEnv)) r.fails.push(`${e.id}.apiKeyEnv names ${ascii(keyEnv)} which is not defined in runtime.env`)
      if (!model) r.fails.push(`${e.id}.model missing`)
    }
    const fc = field(e.text, 'firstChunkTimeoutMs')
    if (fc) r.infos.push(`${e.id}.firstChunkTimeoutMs=${ascii(fc)}`)
  }
  for (const id of ['tool-image-to-prompt', 'tool-video-to-prompt']) {
    if (!es.some(e => e.id === id)) r.warns.push(`no ${id} override (falls back to code default)`)
  }

  // .credentials.yaml: only look for stale Ark references; print the key name part only
  const cred = join(dir, '.credentials.yaml')
  if (existsSync(cred)) {
    readFileSync(cred, 'utf8').split(/\r?\n/).forEach((l, i) => {
      if (ARK.test(l)) r.fails.push(`.credentials.yaml line ${i + 1} references ark/volces ("${ascii(l.split(':')[0].trim().slice(0, 40))}")`)
    })
  }

  // latest-start section of the tenant backend log
  const logFile = join(dir, 'gateway-backend.log')
  if (existsSync(logFile)) {
    const mtime = statSync(logFile).mtimeMs
    const lines = tailText(logFile).split(/\r?\n/)
    const idx = []; lines.forEach((l, i) => { if (/^=== \S+ spawn on port \d+ ===/.test(l)) idx.push(i) })
    const from = idx.length >= 1 ? idx[idx.length - 1] + 1 : 0 // only the LATEST spawn section; the old banner window mixed in earlier spawns
    const bad = lines.slice(from).filter(l => LOG_BAD.test(l))
    const fresh = since !== null && mtime >= since
    if (bad.length) {
      const msg = `backend log (written ${new Date(mtime).toISOString().slice(0, 16)}Z) has ${bad.length} error line(s) in its latest start: ${ascii(bad[0].trim().slice(0, 100))}`
      ;(fresh ? r.fails : r.warns).push(msg)
    } else if (since !== null && !fresh) r.infos.push('backend not restarted since release (log older than --since)')
  } else r.infos.push('no backend log (tenant never started)')
  return r
}

const tenants = readdirSync(join(DATA, 'tenants'), { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort()
for (const tenant of modelOverrides.keys()) {
  if (!tenants.includes(tenant)) { console.log(`model override tenant does not exist: ${tenant}`); process.exit(2) }
}
let failTenants = 0, warnTenants = 0
for (const t of tenants) {
  let r
  try { r = scanTenant(join(DATA, 'tenants', t), modelOverrides.get(t)) } catch (e) { r = { fails: ['scan crashed: ' + ascii(e.message)], warns: [], infos: [] } }
  let status = 'PASS'
  if (r.fails.length) status = 'FAIL'
  else if (r.warns.length) status = 'WARN'
  if (status === 'FAIL') failTenants++; else if (status === 'WARN') warnTenants++
  console.log(`${status}  ${t}${t === '_template' ? ' (template)' : ''}`)
  for (const m of r.fails) console.log(`        FAIL  ${m}`)
  for (const m of r.warns) console.log(`        warn  ${m}`)
  if (status !== 'PASS' || modelOverrides.has(t)) for (const m of r.infos) console.log(`        info  ${m}`)
}
console.log(`tenants scanned: ${tenants.length}, FAIL: ${failTenants}, WARN: ${warnTenants}`)
console.log('RESULT: ' + (failTenants === 0 ? 'PASS' : `FAIL (${failTenants})`))
process.exit(failTenants === 0 ? 0 : 1)
