#!/usr/bin/env node
// Test double standing in for the real 1688 catalog.mjs. Behavior is steered
// by fake-catalog-scenario.json in the cwd (aliBridgeRoot):
//   {"mode":"ok","items":N}  — categories/list succeed; list writes catalog.json + images
//   {"mode":"emptycats"}     — categories succeeds with an empty array
//   {"mode":"nocats"}        — categories succeeds without a categories field
//   {"mode":"blocked"}       — exit 2 with a blocked screenshot
//   {"mode":"nocdp"}         — exit 3, CDP unreachable / not logged in
//   {"mode":"exit1"}         — exit 1 unexpected failure
//   {"mode":"badjson"}       — exit 0 without a parseable JSON line
//   {"mode":"okfalse"}       — exit 0 with ok:false JSON
//   {"mode":"listmissing"}   — list success line missing catalog/out_dir/run_id
//   {"mode":"badcatalog"}    — list points at a non-object catalog.json
//   {"mode":"noitems"}       — list catalog.json without items
//   {"mode":"png"}           — list writes .png main images
//   {"mode":"absimages"}     — list writes absolute image_path values
//   {"mode":"malformeditems"}— list mixes usable and droppable catalog rows
//   {"mode":"missingimage"}  — list names a main image that was never written
//   {"mode":"imagedir"}      — list image_path points at a directory (non-ENOENT copy fail)
//   {"holdMs":N}             — block N ms before emitting (for cancel tests)
//   {"emptyCategory":true}   — list catalog.json with an empty category string

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const argv = process.argv.slice(2)
const cwd = process.cwd()

/** @returns {Record<string, unknown>} the scenario, or an empty object when absent. */
function readScenario() {
  try {
    return JSON.parse(readFileSync(join(cwd, 'fake-catalog-scenario.json'), 'utf8'))
  } catch {
    return {}
  }
}

/**
 * @param {Record<string, unknown>} payload - the single machine-readable line.
 * @param {number} code - process exit code.
 */
function emit(payload, code) {
  process.stdout.write(`${JSON.stringify(payload)}\n`)
  process.exitCode = code
}

const scenario = readScenario()
const holdMs = typeof scenario.holdMs === 'number' ? scenario.holdMs : 0
if (holdMs > 0) {
  const until = Date.now() + holdMs
  while (Date.now() < until) {
    // Hold so a caller can abort the tool/job mid-catalog.
  }
}

if (scenario.mode === 'nocdp') {
  emit({ ok: false, error: 'CDP 连接失败' }, 3)
} else if (scenario.mode === 'blocked') {
  emit({ ok: false, error: '出现滑动验证', blocked_screenshot: join(cwd, 'out', 'blocked.png') }, 2)
} else if (scenario.mode === 'blocked-noshot') {
  emit({ ok: false, error: '出现滑动验证' }, 2)
} else if (scenario.mode === 'exit1') {
  emit({ ok: false, error: 'unexpected catalog failure' }, 1)
} else if (scenario.mode === 'badjson') {
  process.stdout.write('not json at all\n')
  process.exitCode = 0
} else if (scenario.mode === 'okfalse') {
  emit({ ok: false, error: 'catalog refused' }, 0)
} else if (argv[0] === 'check') {
  emit({ ok: true, cdp: true, logged_in: true }, 0)
} else if (argv[0] === 'categories') {
  if (scenario.mode === 'emptycats') {
    emit({ ok: true, categories: [] }, 0)
  } else if (scenario.mode === 'nocats') {
    emit({ ok: true }, 0)
  } else {
    emit({ ok: true, categories: [{ name: '帽子/头巾', count: 1043 }, { name: '围巾' }, { bad: 'row' }, null, 'x'] }, 0)
  }
} else if (argv[0] === 'list' || argv[0] === 'offers') {
  if (scenario.mode === 'listmissing') {
    emit({ ok: true, run_id: 'cat-run-1' }, 0)
    // Missing out_dir/catalog on purpose.
  } else {
    const directUrls = argv[0] === 'offers'
      ? JSON.parse(readFileSync(0, 'utf8')).urls
      : undefined
    const limitIndex = argv.indexOf('--limit')
    let limit
    if (directUrls !== undefined) limit = directUrls.length
    else if (limitIndex < 0) limit = 3
    else limit = Number(argv[limitIndex + 1])
    const total = typeof scenario.items === 'number' ? scenario.items : limit
    const categoryIndex = argv.indexOf('--category')
    const runId = typeof scenario.runId === 'string' ? scenario.runId : 'cat-run-1'
    const outDir = join(cwd, 'out', 'catalog', runId)
    mkdirSync(join(outDir, 'img'), { recursive: true })
    const usePng = scenario.mode === 'png'
    const items = []
    if (scenario.mode === 'malformeditems') {
      items.push(
        null,
        { offer_id: '', product_url: 'x', image_path: 'y' },
        { offer_id: 'bad', product_url: '', image_path: 'y' },
        { offer_id: 'noimg', product_url: 'https://detail.1688.com/offer/noimg.html', image_path: '' },
      )
    }
    for (let index = 1; index <= Math.min(total, limit); index += 1) {
      const directMatch = typeof directUrls?.[index - 1] === 'string'
        ? /\/offer\/(\d+)\.html/.exec(directUrls[index - 1])
        : null
      const offerId = directMatch?.[1] ?? `9000${String(index)}`
      const relative = join('img', `${offerId}${usePng ? '.png' : '.jpg'}`)
      const absolute = join(outDir, relative)
      if (scenario.mode === 'imagedir') {
        mkdirSync(absolute, { recursive: true })
      } else {
        writeFileSync(absolute, Buffer.from(usePng ? '89504e470d0a1a0a' : 'ffd8ffe000104a464946', 'hex'))
      }
      items.push({
        offer_id: offerId,
        title: scenario.mode === 'malformeditems' && index === 1 ? '' : `测试帽子 ${String(index)}`,
        product_url: `https://detail.1688.com/offer/${offerId}.html`,
        image_url: `https://cbu01.alicdn.com/${offerId}.jpg`,
        image_path: scenario.mode === 'absimages' ? absolute : relative,
      })
    }
    if (scenario.mode === 'missingimage') {
      // First offer names a file that was never written.
      items[0] = {
        offer_id: '90001',
        title: '缺图商品',
        product_url: 'https://detail.1688.com/offer/90001.html',
        image_url: '',
        image_path: join('img', 'missing.jpg'),
      }
    }
    const catalogPath = join(outDir, 'catalog.json')
    if (scenario.mode === 'badcatalog') {
      writeFileSync(catalogPath, 'null')
    } else if (scenario.mode === 'noitems') {
      writeFileSync(catalogPath, JSON.stringify({ run_id: runId }))
    } else {
      let sourceUrl
      if (scenario.badMeta === true) sourceUrl = 12
      else if (argv[0] === 'offers') sourceUrl = 'direct-products'
      else sourceUrl = argv[1] ?? ''
      let category
      if (scenario.badMeta === true) category = 12
      else if (scenario.emptyCategory === true) category = ''
      else if (categoryIndex < 0) category = ''
      else category = argv[categoryIndex + 1]
      writeFileSync(catalogPath, JSON.stringify({
        run_id: typeof scenario.omitRunId === 'boolean' && scenario.omitRunId ? undefined : runId,
        source_url: sourceUrl,
        category,
        items: scenario.badMeta === true
          ? [{
              offer_id: '90001',
              title: 12,
              product_url: 'https://detail.1688.com/offer/90001.html',
              image_url: 12,
              image_path: join('img', '90001.jpg'),
            }]
          : items,
      }))
    }
    emit({ ok: true, run_id: runId, out_dir: outDir, catalog: catalogPath, count: items.length }, 0)
  }
} else {
  process.stderr.write('fake catalog: unknown command\n')
  process.exitCode = 64
}
