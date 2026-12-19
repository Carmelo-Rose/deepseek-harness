#!/usr/bin/env node
// Test double standing in for the real 1688 catalog.mjs. Behavior is steered
// by fake-catalog-scenario.json in the cwd (aliBridgeRoot):
//   {"mode":"ok","items":N}  — categories/list succeed; list writes catalog.json + images
//   {"mode":"blocked"}       — exit 2 with a blocked screenshot
//   {"mode":"nocdp"}         — exit 3, CDP unreachable / not logged in
//   {"mode":"badjson"}       — exit 0 without a parseable JSON line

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

if (scenario.mode === 'nocdp') {
  emit({ ok: false, error: 'CDP 连接失败' }, 3)
} else if (scenario.mode === 'blocked') {
  emit({ ok: false, error: '出现滑动验证', blocked_screenshot: join(cwd, 'out', 'blocked.png') }, 2)
} else if (scenario.mode === 'badjson') {
  process.stdout.write('not json at all\n')
  process.exitCode = 0
} else if (argv[0] === 'check') {
  emit({ ok: true, cdp: true, logged_in: true }, 0)
} else if (argv[0] === 'categories') {
  emit({ ok: true, categories: [{ name: '帽子/头巾', count: 1043 }, { name: '围巾' }, { bad: 'row' }] }, 0)
} else if (argv[0] === 'list' || argv[0] === 'offers') {
  const directUrls = argv[0] === 'offers' ? JSON.parse(readFileSync(0, 'utf8')).urls : undefined
  const limitIndex = argv.indexOf('--limit')
  let limit
  if (directUrls === undefined) limit = limitIndex < 0 ? 3 : Number(argv[limitIndex + 1])
  else limit = directUrls.length
  const total = typeof scenario.items === 'number' ? scenario.items : limit
  const categoryIndex = argv.indexOf('--category')
  const runId = typeof scenario.runId === 'string' ? scenario.runId : 'cat-run-1'
  const outDir = join(cwd, 'out', 'catalog', runId)
  mkdirSync(join(outDir, 'img'), { recursive: true })
  const items = []
  for (let index = 1; index <= Math.min(total, limit); index += 1) {
    const offerId = typeof directUrls?.[index - 1] === 'string'
      ? (/\/offer\/(\d+)\.html/.exec(directUrls[index - 1])?.[1] ?? `9000${String(index)}`)
      : `9000${String(index)}`
    writeFileSync(join(outDir, 'img', `${offerId}.jpg`), Buffer.from('ffd8ffe000104a464946', 'hex'))
    items.push({
      offer_id: offerId,
      title: `测试帽子 ${String(index)}`,
      product_url: `https://detail.1688.com/offer/${offerId}.html`,
      image_url: `https://cbu01.alicdn.com/${offerId}.jpg`,
      image_path: join('img', `${offerId}.jpg`),
    })
  }
  const catalogPath = join(outDir, 'catalog.json')
  writeFileSync(catalogPath, JSON.stringify({
    run_id: runId,
    source_url: argv[1] ?? '',
    category: categoryIndex < 0 ? '' : argv[categoryIndex + 1],
    items,
  }))
  emit({ ok: true, run_id: runId, out_dir: outDir, catalog: catalogPath, count: items.length }, 0)
} else {
  process.stderr.write('fake catalog: unknown command\n')
  process.exitCode = 64
}
