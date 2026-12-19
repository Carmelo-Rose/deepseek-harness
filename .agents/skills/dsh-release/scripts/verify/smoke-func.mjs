// smoke-func.mjs [--only=deepseek,dashscope,image2] [--paid] [--image-model=<id>]
// Functional probes of the upstream model providers, using the SAME keys the prod gateway uses (runtime.env).
// Sends only tiny requests. Writes nothing. Never prints a key: every output line is redacted against all secret values in runtime.env.
//   deepseek  : GET /models (free) + one 8-token chat completion
//   dashscope : one text request and one image request against the baseUrl/model/apiKeyEnv found in the _template tenant patch
//               (the video-reverse video_url payload is NOT exercised; it shares endpoint, model and key with the image probe)
//   image2    : free auth check (GET result?id=<bogus>), and with --paid one real minimal generation (billable)
// ASCII output, last line = RESULT: PASS|FAIL (n).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'

const DATA = process.env.DSH_GATEWAY_DATA || 'D:\\hyk_sort\\dsh-lan'
const args = process.argv.slice(2)
const opt = (k, d) => args.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d
const only = opt('only', 'deepseek,dashscope,image2,product,classifier').split(',')
const paid = args.includes('--paid')

const env = Object.fromEntries(readFileSync(join(DATA, 'config', 'runtime.env'), 'utf8').split(/\r?\n/)
  .filter(l => l.trim() && !l.trim().startsWith('#') && l.includes('='))
  .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')] }))
const secrets = Object.entries(env).filter(([k, v]) => /KEY|TOKEN|SECRET/i.test(k) && v.length >= 8).map(([, v]) => v)
const ascii = s => secrets.reduce((acc, v) => acc.split(v).join('<redacted>'), String(s)).replace(/[\r\n]+/g, ' ').replace(/[^\x20-\x7E]/g, '?')

let fails = 0
const out = (level, msg) => { if (level === 'FAIL') fails++; console.log(`${level.padEnd(4)}  ${ascii(msg)}`) }

async function http(method, url, { key, body, timeout = 30000 } = {}) {
  const t0 = Date.now()
  try {
    const res = await fetch(url, {
      method, redirect: 'error', signal: AbortSignal.timeout(timeout),
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(key ? { authorization: `Bearer ${key}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
    const text = await res.text()
    let json; try { json = JSON.parse(text) } catch (_parseFailed) { /* Non-JSON response bodies leave json undefined. */ }
    return { status: res.status, json, text, ms: Date.now() - t0 }
  } catch (e) { return { status: 0, error: `${e.name}: ${e.cause?.code ?? e.message}`, ms: Date.now() - t0 } }
}
const errBrief = r => {
  if (r.status === 0) return r.error
  const e = r.json?.error
  return `HTTP ${r.status} ${(typeof e === 'string' ? e : e?.code ?? e?.message ?? r.json?.message ?? r.text).toString().slice(0, 90)}`
}

// 32x32 RGB gradient PNG, built by hand (no dependencies). Tiny, but above the minimum side length vision models accept.
function tinyPng() {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
  const crc32 = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td))
    return Buffer.concat([len, td, crc])
  }
  const W = 32, H = 32
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2
  const raw = Buffer.alloc((W * 3 + 1) * H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = y * (W * 3 + 1); raw[o] = 0
    raw[o + 1 + x * 3] = x * 8; raw[o + 2 + x * 3] = y * 8; raw[o + 3 + x * 3] = 128
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

async function deepseek() {
  const key = env.DEEPSEEK_API_KEY
  if (!key) return out('FAIL', 'deepseek: DEEPSEEK_API_KEY missing in runtime.env')
  const base = 'https://api.deepseek.com'
  const list = await http('GET', `${base}/models`, { key })
  if (list.status !== 200 || !Array.isArray(list.json?.data)) return out('FAIL', `deepseek: GET /models -> ${errBrief(list)}`)
  const ids = list.json.data.map(m => m.id)
  out('PASS', `deepseek: key accepted, ${ids.length} model(s) listed (${list.ms} ms)`)
  const want = 'deepseek-flash' // agent-default-model in the tenant patches
  if (ids.includes(want)) out('PASS', `deepseek: tenant default model ${want} is listed`)
  else out('WARN', `deepseek: tenant default model ${want} is not in the /models list (listed: ${ids.slice(0, 8).join(', ')})`)
  const model = ids.includes(want) ? want : (ids.find(i => /flash|chat/.test(i)) ?? ids[0])
  const chat = await http('POST', `${base}/chat/completions`, { key, timeout: 60000, body: { model, max_tokens: 8, messages: [{ role: 'user', content: 'ping' }] } })
  if (chat.status === 200 && Array.isArray(chat.json?.choices)) out('PASS', `deepseek: chat completion ok with ${model} (${chat.ms} ms)`)
  else out('FAIL', `deepseek: chat completion with ${model} -> ${errBrief(chat)}`)
}

// baseUrl / model / apiKeyEnv exactly as the _template tenant patch (what new tenants get) configures them
function reverseCfg(id) {
  const text = readFileSync(join(DATA, 'tenants', '_template', 'profiles', 'web', 'cordis.patch.yml'), 'utf8')
    .split(/\r?\n/).filter(l => !/^\s*#/.test(l)).join('\n')
  const chunk = text.split(/^(?=- id:)/m).find(c => new RegExp(`^- id:\\s*${id}\\b`).test(c))
  const f = k => chunk?.match(new RegExp(`^\\s+${k}:\\s*(.+?)\\s*$`, 'm'))?.[1].replace(/^["']|["']$/g, '')
  return chunk ? { baseUrl: f('baseUrl'), model: f('model'), apiKeyEnv: f('apiKeyEnv') } : null
}
async function dashscope() {
  const img = reverseCfg('tool-image-to-prompt'), vid = reverseCfg('tool-video-to-prompt')
  if (!img?.baseUrl || !img.model || !img.apiKeyEnv) return out('FAIL', 'dashscope: tool-image-to-prompt config not found in the _template patch')
  const key = env[img.apiKeyEnv]
  if (!key) return out('FAIL', `dashscope: ${img.apiKeyEnv} (named by the template patch) is missing in runtime.env`)
  const url = `${img.baseUrl.replace(/\/+$/, '')}/chat/completions`
  const text = await http('POST', url, { key, timeout: 60000, body: { model: img.model, max_tokens: 8, messages: [{ role: 'user', content: 'ping' }] } })
  if (text.status === 200 && Array.isArray(text.json?.choices)) out('PASS', `dashscope: text request ok with ${img.model} (${text.ms} ms)`)
  else out('FAIL', `dashscope: text request with ${img.model} -> ${errBrief(text)}`)
  const png = `data:image/png;base64,${tinyPng().toString('base64')}`
  const image = await http('POST', url, {
    key, timeout: 90000,
    body: { model: img.model, max_tokens: 16, messages: [{ role: 'system', content: 'Describe the image in five words.' }, { role: 'user', content: [{ type: 'image_url', image_url: { url: png } }] }] },
  })
  if (image.status === 200 && image.json?.choices?.[0]?.message) out('PASS', `dashscope: image request ok with ${img.model} (${image.ms} ms)`)
  else out('FAIL', `dashscope: image request with ${img.model} -> ${errBrief(image)}`)
  if (vid && (vid.baseUrl !== img.baseUrl || vid.model !== img.model || vid.apiKeyEnv !== img.apiKeyEnv)) out('WARN', 'dashscope: video-reverse is configured differently from image-reverse in the template patch and is NOT probed')
  else out('INFO', 'dashscope: video-reverse shares endpoint, model and key with image-reverse (video_url payload not exercised)')
}

// Same URL rule as packages/media/image-generation endpointUrl(): an absolute path REPLACES any path in the base. Prod's
// MONO_IMAGE_BASE_URL is the full generate URL (https://host/v1/api/generate), so naive string concatenation 404s.
const endpointUrl = (baseUrl, path) => new URL(path, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`).toString()

async function image2() {
  const base = env.MONO_IMAGE_BASE_URL, key = env.MONO_IMAGE_API_KEY
  if (!base || !key) return out('FAIL', 'image2: MONO_IMAGE_BASE_URL / MONO_IMAGE_API_KEY missing in runtime.env')
  const generateUrl = endpointUrl(base, '/v1/api/generate')
  const resultUrl = id => `${endpointUrl(base, '/v1/api/result')}?id=${encodeURIComponent(id)}`
  const bogus = `healthcheck-${Date.now()}`
  const good = await http('GET', resultUrl(bogus), { key })
  const bad = await http('GET', resultUrl(bogus), { key: 'invalid-key-for-healthcheck' })
  out('INFO', `image2: result?id=<bogus> with the real key -> ${errBrief(good)}; with an invalid key -> ${errBrief(bad)}`)
  if (good.status === 0) out('FAIL', 'image2: vendor unreachable')
  else if ([401, 403].includes(good.status)) out('FAIL', 'image2: vendor rejected the real key')
  else if ([401, 403].includes(bad.status)) out('PASS', 'image2: vendor reachable and the key is accepted (free check discriminates good vs invalid key)')
  else out('WARN', 'image2: free auth check is inconclusive (an invalid key was not rejected differently); only --paid proves the key')
  if (!paid) return out('INFO', 'image2: billable generation skipped (add --paid)')

  const model = opt('image-model', 'gpt-image-2.5')
  // replyType async like the prod deployment: the vendor answers with a task id at once and we poll, so no long-held connection
  const created = await http('POST', generateUrl, {
    key, timeout: 90000,
    body: { model, prompt: 'a plain light grey square, flat colour, no text', images: [], aspectRatio: '1:1', replyType: 'async' },
  })
  const settle = r => {
    const s = JSON.stringify(r.json ?? r.text ?? '')
    if (/"url"\s*:\s*"https?:\/\//.test(s)) return 'ok'
    if (/"status"\s*:\s*"(failed|error)"/i.test(s)) return 'failed'
    return null
  }
  if (created.status < 200 || created.status >= 300) return out('FAIL', `image2: generate (${model}) -> ${errBrief(created)}`)
  let verdict = settle(created); const id = created.json?.id ?? created.json?.data?.id
  const t0 = Date.now()
  while (!verdict && id && Date.now() - t0 < 180000) {
    await new Promise(r => setTimeout(r, 3000))
    const p = await http('GET', resultUrl(id), { key })
    verdict = settle(p)
    if (!verdict && ![200, 202, 404].includes(p.status) && p.status !== 0) return out('FAIL', `image2: polling ${model} -> ${errBrief(p)}`)
  }
  if (verdict === 'ok') out('PASS', `image2: minimal generation with ${model} produced an image (${((Date.now() - t0) / 1000).toFixed(0)} s after create) [billable]`)
  else {
    let reason = 'returned neither a result nor a task id'
    if (verdict === 'failed') reason = 'reported failure'
    else if (id) reason = 'timed out after 180 s'
    out('FAIL', `image2: generation with ${model} ${reason}`)
  }
}

// Product-set (shangpin taotu) backends, free: ComfyUI (main/SKU rendering on the GPU) and the Toolbox cutout gateway.
// This proves the dependencies are up, NOT that a product set renders; a real run is billable and writes under PRODUCT_DETAIL_ROOT.
async function product() {
  const comfy = env.COMFYUI_URL?.replace(/\/+$/, '')
  if (!comfy) out('FAIL', 'product: COMFYUI_URL missing in runtime.env')
  else {
    const stats = await http('GET', `${comfy}/system_stats`, { timeout: 10000 })
    if (stats.status !== 200) out('FAIL', `product: ComfyUI /system_stats -> ${errBrief(stats)}`)
    else {
      const dev = stats.json?.devices?.[0]
      const free = dev?.vram_free ? `${(dev.vram_free / 2 ** 30).toFixed(1)} GiB VRAM free` : 'VRAM unknown'
      out('PASS', `product: ComfyUI reachable (${ascii(dev?.name ?? 'device unknown').slice(0, 40)}, ${free})`)
    }
    const q = await http('GET', `${comfy}/queue`, { timeout: 10000 })
    if (q.status === 200) out('INFO', `product: ComfyUI queue running=${q.json?.queue_running?.length ?? '?'} pending=${q.json?.queue_pending?.length ?? '?'} (a busy GPU slows any product-set run)`)
  }
  const tb = env.TOOLBOX_GATEWAY_URL
  if (!tb) out('FAIL', 'product: TOOLBOX_GATEWAY_URL missing in runtime.env')
  else {
    const r = await http('GET', tb, { timeout: 10000 })
    // any HTTP answer (even 401/404) means the gateway is up; only a transport failure is a problem
    if (r.status === 0) out('FAIL', `product: Toolbox cutout gateway unreachable (${r.error})`)
    else out('PASS', `product: Toolbox cutout gateway answers (HTTP ${r.status}, ${r.ms} ms)`)
  }
  out('INFO', 'product: PRODUCT_SOURCE_ROOT / PRODUCT_DETAIL_ROOT are on network shares the SSH session cannot see; only the tenant backends can, so they are not checked here')
}

// Product-set whole-product classifier (packages/media/product-pipeline/src/cloud-main-source.ts). A main-image run classifies every original with
// this vision call; an EMPTY answer is parsed as "" and the original is dropped with "invalid classification JSON: Unexpected end of JSON input".
// Same request shape as the real code (system instruction + image_url + short text, max_tokens=256); values from the live overlay / job row 2026-10-20:
// baseUrl https://api.deepseek.com, model deepseek-flash, key DEEPSEEK_API_KEY. A synthetic image, so only the "answers with parseable JSON" mechanism is tested.
async function classifier() {
  const key = env.DEEPSEEK_API_KEY, base = 'https://api.deepseek.com', model = 'deepseek-flash', maxTokens = 256, N = Number(opt('n', '6'))
  if (!key) return out('FAIL', 'classifier: DEEPSEEK_API_KEY missing in runtime.env')
  const png = `data:image/png;base64,${tinyPng().toString('base64')}`
  const system = '你是电商商品原图筛选器。只判断图片是否展示完整的同一件商品，不判断角度模板，不美化或补全商品。只输出JSON：{"kind":"full|detail|unknown","confidence":0.0,"reason":"简短原因"}。'
  let empty = 0, bad = 0, httpErr = 0; const info = []
  for (let i = 0; i < N; i++) {
    const r = await http('POST', `${base}/chat/completions`, { key, timeout: 90000, body: { model, max_tokens: maxTokens, messages: [{ role: 'system', content: system }, { role: 'user', content: [{ type: 'image_url', image_url: { url: png } }, { type: 'text', text: '判断这张原图是完整商品、局部特写还是无法判断。' }] }] } })
    if (r.status !== 200) { httpErr++; info.push(`http${r.status || 'ERR'}`); continue }
    const msg = r.json?.choices?.[0]?.message, finish = r.json?.choices?.[0]?.finish_reason
    const content = typeof msg?.content === 'string' ? msg.content.trim() : ''
    const reasoning = typeof msg?.reasoning_content === 'string' ? msg.reasoning_content.length : 0
    const s = content.indexOf('{'), e = content.lastIndexOf('}')
    let ok = false; try { ok = s >= 0 && !!JSON.parse(content.slice(s, e + 1)) } catch (_parseFailed) { /* Malformed JSON marks this completion invalid. */ }
    if (!content) empty++; else if (!ok) bad++
    let label = 'EMPTY'
    if (ok) label = 'ok'
    else if (content) label = 'badjson'
    info.push(`${label}(finish=${finish},ctok=${r.json?.usage?.completion_tokens ?? '?'},reasoning_chars=${reasoning})`)
  }
  const failedCount = empty + bad + httpErr
  let level = 'WARN'
  if (failedCount === 0) level = 'PASS'
  else if (failedCount * 2 >= N) level = 'FAIL'
  out(level, `classifier: ${N - empty - bad - httpErr}/${N} parseable answers from ${model} @max_tokens=${maxTokens}; empty=${empty} badjson=${bad} http-errors=${httpErr}; ${info.join(' ')}`)
}

const tasks = { deepseek, dashscope, image2, product, classifier }
for (const name of only) {
  if (!tasks[name]) { out('FAIL', `unknown probe ${name}`); continue }
  try { await tasks[name]() } catch (e) { out('FAIL', `${name}: probe crashed: ${e.message}`) }
}
console.log('RESULT: ' + (fails === 0 ? 'PASS' : `FAIL (${fails})`))
// no process.exit(): on Windows it can trip a libuv assertion (exit code 9) while fetch handles are closing
process.exitCode = fails === 0 ? 0 : 1
