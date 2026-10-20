// classifier-real.mjs <dir with jpgs> [--n=2] - replay the product-set whole-product classifier on REAL originals, in three variants:
//   A = exactly what prod sends (max_tokens 256)   B = max_tokens 1024   C = max_tokens 256 + thinking disabled
// Free of image generation; only DeepSeek chat calls. Prints one line per (file, variant, run). Never prints the key.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const dir = process.argv[2]
const N = Number((process.argv.find(a => a.startsWith('--n=')) ?? '--n=2').slice(4))
const envText = readFileSync('D:\\hyk_sort\\dsh-lan\\config\\runtime.env', 'utf8')
const key = envText.split(/\r?\n/).find(l => l.startsWith('DEEPSEEK_API_KEY='))?.slice(17).trim().replace(/^["']|["']$/g, '')
if (!key) { console.log('FAIL no DEEPSEEK_API_KEY'); process.exitCode = 1 }
else {
  const SYSTEM = '你是电商商品原图筛选器。只判断图片是否展示完整的同一件商品，不判断角度模板，不美化或补全商品。只输出JSON：{"kind":"full|detail|unknown","confidence":0.0,"reason":"简短原因"}。full：商品整体可见，包括正面、侧面、斜视、俯视、完整背面或背面的扣带朝向；完整背面没有正面Logo也必须是full。detail：仅展示局部面料、刺绣、扣带、内衬、标签或五金等特写，主要商品被画面截断。unknown：商品整体是否完整无法可靠判断、遮挡严重、多件商品或图片无法辨认。不要因商品面积小、没有Logo或缺少角度预设把完整商品判为detail。不要把局部放大图当成full。'
  const variants = { A: { max_tokens: 256 }, B: { max_tokens: 1024 }, C: { max_tokens: 256, thinking: { type: 'disabled' } } }
  const ascii = s => String(s).replace(/[^\x20-\x7E]/g, '?')
  const tally = {}
  for (const f of readdirSync(dir).filter(n => /\.jpe?g$/i.test(n)).sort()) {
    const b64 = readFileSync(join(dir, f)).toString('base64')
    for (const [v, extra] of Object.entries(variants)) for (let i = 0; i < N; i++) {
      const t0 = Date.now()
      let line
      try {
        const res = await fetch('https://api.deepseek.com/chat/completions', {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(90000),
          headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
          body: JSON.stringify({ model: 'deepseek-flash', ...extra, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + b64 } }, { type: 'text', text: '判断这张原图是完整商品、局部特写还是无法判断。' }] }] }),
        })
        const j = await res.json().catch(() => null)
        if (!res.ok) line = `HTTP ${res.status} ${ascii(JSON.stringify(j?.error ?? j)).slice(0, 100)}`
        else {
          const m = j.choices?.[0]?.message, content = typeof m?.content === 'string' ? m.content.trim() : ''
          const s = content.indexOf('{'), e = content.lastIndexOf('}')
          let kind = 'EMPTY'
          if (content) { try { kind = JSON.parse(content.slice(s, e + 1)).kind } catch { kind = 'BADJSON' } }
          line = `${kind}  finish=${j.choices?.[0]?.finish_reason} ctok=${j.usage?.completion_tokens} reasoning_chars=${(m?.reasoning_content ?? '').length} content_chars=${content.length}`
          ;(tally[v] ??= { ok: 0, bad: 0 })[kind === 'EMPTY' || kind === 'BADJSON' ? 'bad' : 'ok']++
        }
      } catch (e) { line = 'ERR ' + ascii(e.name + ' ' + (e.cause?.code ?? e.message)) }
      console.log(`${f}  ${v}#${i + 1}  ${line}  (${Date.now() - t0} ms)`)
    }
  }
  console.log('--- tally (ok = parseable answer): ' + Object.entries(tally).map(([v, t]) => `${v}: ${t.ok} ok / ${t.bad} bad`).join('   '))
}
