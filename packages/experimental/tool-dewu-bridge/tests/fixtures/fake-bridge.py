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

fs.writeFileSync(path.join(cwd, 'last-argv.json'), JSON.stringify(argv))

const scenario = readScenario()
if (scenario.mode === 'fail') {
  emit({
    ok: false,
    error: '风控/验证页（「滑块」）。已截图 out\\blocked.png。请人手处理后再重跑，不要自动过验证。',
    blocked_screenshot: path.join(cwd, 'out', 'blocked.png'),
  }, 2)
  return
}

if (scenario.mode === 'fail-no-json') {
  process.stderr.write('raw risk-control page without JSON\n')
  process.exitCode = 2
  return
}

if (scenario.mode === 'fail-stdout-only') {
  process.stdout.write('unparseable risk text\n')
  process.exitCode = 2
  return
}

if (scenario.mode === 'fail-empty') {
  process.exitCode = 2
  return
}

if (scenario.mode === 'fail-no-error') {
  emit({
    ok: false,
    blocked_screenshot: path.join(cwd, 'out', 'blocked.png'),
  }, 2)
  return
}

if (scenario.mode === 'fail-no-screenshot') {
  emit({ ok: false, error: '风控页无截图' }, 2)
  return
}

if (scenario.mode === 'device-unavailable') {
  const serialIndex = argv.indexOf('--serial')
  const serial = serialIndex >= 0 ? argv[serialIndex + 1] : '(none)'
  emit({
    ok: false,
    device_unavailable: true,
    error: `--serial ${serial} 不在线。当前在线设备：无。`,
  }, 3)
  return
}

if (scenario.mode === 'device-unavailable-no-error') {
  emit({ ok: false, device_unavailable: true }, 3)
  return
}

if (scenario.mode === 'exit-other') {
  process.stderr.write('unexpected bridge fault\n')
  process.exitCode = 7
  return
}

if (scenario.mode === 'success-no-json') {
  process.stdout.write('search finished without a JSON line\n')
  process.exitCode = 0
  return
}

if (scenario.mode === 'success-bad-fields') {
  emit({ ok: true, run_id: 'partial' }, 0)
  return
}

if (scenario.mode === 'killed') {
  process.kill(process.pid, 'SIGTERM')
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

const empty = scenario.mode === 'empty' || scenario.empty === true
const top5 = scenario.mode === 'empty-cards'
  ? []
  : empty
    ? []
    : Array.isArray(scenario.top5)
      ? scenario.top5
      : [
        { rank: 1, title: '波点吊带连衣裙', price: '¥279', original_price: '¥499', sales: '173人购买' },
        { rank: 2, title: '复古波点衬衫', price: '¥199', original_price: '', sales: '' },
        // Dropped by readManifestCard (missing price).
        { rank: 3, title: 'broken' },
        null,
        'skip',
      ]
const post = scenario.mode === 'no-post'
  ? []
  : Array.isArray(scenario.post_top3)
    ? scenario.post_top3
    : [
      {
        rank: 6,
        title: '法式波点裙',
        price: '¥329',
        original_price: '',
        sales: '88人购买',
        img_bounds: '[0,0][100,100]',
        image_path: 'post_top3/rank6.jpg',
      },
      // Empty image_path is skipped by collectRunImages.
      { rank: 7, title: '无图卡', price: '¥10', image_path: '' },
    ]

if (scenario.mode !== 'missing-images') {
  fs.writeFileSync(path.join(runDir, 'result_page.png'), Buffer.from('89504e470d0a1a0a', 'hex'))
  if (post.some(card => card && card.image_path === 'post_top3/rank6.jpg')) {
    fs.writeFileSync(path.join(runDir, 'post_top3', 'rank6.jpg'), Buffer.from('ffd8ffe000104a464946', 'hex'))
  }
}

if (scenario.mode === 'unsupported-ext') {
  fs.writeFileSync(path.join(runDir, 'post_top3', 'rank6.bmp'), Buffer.from('BM', 'utf8'))
  post.length = 0
  post.push({
    rank: 6,
    title: 'bmp crop',
    price: '¥1',
    image_path: 'post_top3/rank6.bmp',
  })
}

if (scenario.mode === 'dir-as-image') {
  fs.mkdirSync(path.join(runDir, 'post_top3', 'not-a-file'), { recursive: true })
  post.length = 0
  post.push({
    rank: 6,
    title: 'dir crop',
    price: '¥1',
    image_path: 'post_top3/not-a-file',
  })
}

const manifest = {
  run_id: runId,
  ok: true,
  empty,
  query: argv[1] ?? '',
  top5,
  post_top3: post,
  count_post_top3: post.length,
  screenshot: 'result_page.png',
  count: top5.length,
}
if (scenario.mode === 'manifest-not-object') {
  fs.writeFileSync(path.join(runDir, 'manifest.json'), 'null')
} else if (scenario.mode === 'manifest-missing-arrays') {
  fs.writeFileSync(path.join(runDir, 'manifest.json'), JSON.stringify({ empty: false }))
} else {
  fs.writeFileSync(path.join(runDir, 'manifest.json'), JSON.stringify(manifest))
}

emit({
  ok: true,
  run_id: runId,
  run_dir: runDir,
  manifest: path.join(runDir, 'manifest.json'),
  empty,
  count: top5.length,
  count_post_top3: post.length,
  serial: argv.includes('--serial') ? argv[argv.indexOf('--serial') + 1] : 'FAKE',
}, 0)
