#!/usr/bin/env node
// Test double standing in for the real Python bridge.py. The tool spawns
// `python bridge.py search ...` with python resolved to process.execPath
// (node), and node executes this file as CommonJS regardless of its .py
// extension. Behavior is steered by fake-scenario.json in the cwd (bridgeRoot):
//   {"mode":"success"}                — write a run dir + manifest, emit ok JSON
//   {"mode":"fail"}                   — emit the exit-2 risk-control error JSON
//   {"mode":"busy","times":N}         — emit the exit-3 busy JSON N times first
'use strict'
const fs = require('node:fs')
const path = require('node:path')

const argv = process.argv.slice(2)
const cwd = process.cwd()
const scenarioPath = path.join(cwd, 'fake-scenario.json')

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

if (argv[0] === 'check') {
  emit({ ok: true, serial: 'FAKE', model: 'fake-model', android: '99', dewu_installed: true }, 0)
  return
}

if (argv[0] !== 'search') {
  process.stderr.write('fake bridge: unknown command\n')
  process.exitCode = 64
  return
}

const scenario = readScenario()
if (scenario.mode === 'fail') {
  emit({
    ok: false,
    error: '风控/验证页（「滑块」）。已截图 out\\blocked.png。请人手处理后再重跑，不要自动过验证。',
    blocked_screenshot: path.join(cwd, 'out', 'blocked.png'),
  }, 2)
  return
}

if (scenario.mode === 'busy') {
  const remaining = typeof scenario.times === 'number' ? scenario.times : 1
  if (remaining > 0) {
    fs.writeFileSync(scenarioPath, JSON.stringify({ ...scenario, times: remaining - 1 }))
    emit({ ok: false, busy: true, error: '手机正被另一次搜款占用。' }, 3)
    return
  }
}

const runId = typeof scenario.runId === 'string' ? scenario.runId : 'fake-run-1'
const runDir = path.join(cwd, 'out', 'runs', runId)
fs.mkdirSync(path.join(runDir, 'post_top3'), { recursive: true })
const top5 = [
  { rank: 1, title: '波点吊带连衣裙', price: '¥279', original_price: '¥499', sales: '173人购买' },
  { rank: 2, title: '复古波点衬衫', price: '¥199', original_price: '', sales: '' },
]
const post = [
  { rank: 6, title: '法式波点裙', price: '¥329', original_price: '', sales: '88人购买', img_bounds: '[0,0][100,100]', image_path: 'post_top3/rank6.jpg' },
]
fs.writeFileSync(path.join(runDir, 'result_page.png'), Buffer.from('89504e470d0a1a0a', 'hex'))
fs.writeFileSync(path.join(runDir, 'post_top3', 'rank6.jpg'), Buffer.from('ffd8ffe000104a464946', 'hex'))
const manifest = {
  run_id: runId,
  ok: true,
  empty: false,
  query: argv[1] ?? '',
  top5,
  post_top3: post,
  count_post_top3: post.length,
  screenshot: 'result_page.png',
  count: top5.length,
}
fs.writeFileSync(path.join(runDir, 'manifest.json'), JSON.stringify(manifest))
emit({
  ok: true,
  run_id: runId,
  run_dir: runDir,
  manifest: path.join(runDir, 'manifest.json'),
  empty: false,
  count: top5.length,
  count_post_top3: post.length,
}, 0)
