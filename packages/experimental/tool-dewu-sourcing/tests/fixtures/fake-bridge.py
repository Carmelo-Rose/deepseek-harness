#!/usr/bin/env node
// Test double standing in for the real Python bridge.py, spawned as
// `python bridge.py search ...` with python resolved to process.execPath, so
// node executes this file as CommonJS regardless of its .py extension. Unlike
// the tool-dewu-bridge fixture this one also crops Top5, which the sourcing
// judge compares against. Steered by fake-bridge-scenario.json in the cwd:
//   {"mode":"success"}                    — manifest with 5 cropped Top5 cards
//   {"mode":"empty"}                      — manifest with empty:true and no cards
//   {"mode":"nocrops"}                    — Top5 cards without image_path
//   {"mode":"fail"}                       — exit-2 risk-control error JSON
//   {"failOnQuery":"<substring>"}         — exit 2 only for a matching query path
'use strict'
const fs = require('node:fs')
const path = require('node:path')

const argv = process.argv.slice(2)
const cwd = process.cwd()
const scenarioPath = path.join(cwd, 'fake-bridge-scenario.json')

function emit(payload, code) {
  process.stdout.write(`${JSON.stringify(payload)}\n`)
  process.exitCode = code
}

function readScenario() {
  try {
    return JSON.parse(fs.readFileSync(scenarioPath, 'utf8'))
  } catch {
    return {}
  }
}

if (argv[0] !== 'search') {
  process.stderr.write('fake bridge: unknown command\n')
  process.exitCode = 64
  return
}

const scenario = readScenario()
const query = argv[1] ?? ''
const blocked = scenario.mode === 'fail'
  || (typeof scenario.failOnQuery === 'string' && query.includes(scenario.failOnQuery))
if (blocked) {
  emit({
    ok: false,
    error: '风控/验证页（「滑块」）。已截图 out\\blocked.png。请人手处理后再重跑，不要自动过验证。',
    blocked_screenshot: path.join(cwd, 'out', 'blocked.png'),
  }, 2)
  return
}

// Each search gets its own run dir so the sourcing loop's per-offer copies
// cannot collide across offers.
const runId = `fake-run-${path.basename(query).replace(/\W+/g, '')}`
const runDir = path.join(cwd, 'out', 'runs', runId)
fs.mkdirSync(path.join(runDir, 'top5'), { recursive: true })
fs.writeFileSync(path.join(runDir, 'result_page.png'), Buffer.from('89504e470d0a1a0a', 'hex'))

const empty = scenario.mode === 'empty'
const crops = scenario.mode !== 'nocrops'
const top5 = []
if (!empty) {
  for (let rank = 1; rank <= 5; rank += 1) {
    const card = { rank, title: `得物商品 ${rank}`, price: `¥${100 + rank}`, original_price: '', sales: '' }
    if (crops) {
      const relative = path.join('top5', `rank${rank}.jpg`)
      fs.writeFileSync(path.join(runDir, relative), Buffer.from('ffd8ffe000104a464946', 'hex'))
      card.image_path = relative
    }
    top5.push(card)
  }
}

const manifest = {
  run_id: runId,
  ok: true,
  empty,
  query,
  top5,
  post_top3: [],
  count_post_top3: 0,
  screenshot: 'result_page.png',
  count: top5.length,
}
fs.writeFileSync(path.join(runDir, 'manifest.json'), JSON.stringify(manifest))
emit({
  ok: true,
  run_id: runId,
  run_dir: runDir,
  manifest: path.join(runDir, 'manifest.json'),
  empty,
  count: top5.length,
  count_post_top3: 0,
}, 0)
