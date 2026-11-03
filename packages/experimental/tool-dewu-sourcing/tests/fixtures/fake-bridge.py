#!/usr/bin/env node
// Test double standing in for the real Python bridge.py, spawned as
// `python bridge.py search ...` with python resolved to process.execPath, so
// node executes this file as CommonJS regardless of its .py extension. Unlike
// the tool-dewu-bridge fixture this one also crops Top5, which the sourcing
// judge compares against. Steered by fake-bridge-scenario.json in the cwd:
//   {"mode":"success"}                    — manifest with 5 cropped Top5 cards
//   {"mode":"empty"}                      — manifest with empty:true and no cards
//   {"mode":"nocards"}                    — empty:false with an empty top5 array
//   {"mode":"nocrops"}                    — Top5 cards without image_path
//   {"mode":"badext"}                     — Top5 crops with an unsupported extension
//   {"mode":"missingcrops"}               — Top5 names crops that are not on disk
//   {"mode":"cropdir"}                    — Top5 image_path points at a directory (non-ENOENT read fail)
//   {"mode":"noscreenshot"}               — success without result_page.png
//   {"mode":"pngquery"}                   — same as success (query ext handled by caller)
//   {"mode":"busy","times":N}             — exit-3 busy lock JSON N times, then success
//   {"mode":"fail"}                       — exit-2 risk-control error JSON
//   {"failOnQuery":"<substring>"}         — exit 2 only for a matching query path
//   {"failOnSerial":"<serial>"}           — exit 2 only for that --serial
//   {"unavailableSerial":"<serial>"}      — exit 3 device_unavailable for that serial
//   {"holdMs":N}                          — block N ms so parallel workers overlap
//   {"waitForWorkers":N}                  — wait until N distinct serials reach the first search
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

function flag(name) {
  const index = argv.indexOf(name)
  return index >= 0 ? argv[index + 1] : undefined
}

function trackInflight() {
  const dir = path.join(cwd, 'inflight')
  fs.mkdirSync(dir, { recursive: true })
  const token = `${process.pid}-${Date.now()}-${Math.random()}`
  const file = path.join(dir, token)
  fs.writeFileSync(file, '')
  const n = fs.readdirSync(dir).length
  const peakPath = path.join(cwd, 'peak-inflight')
  let prev = 0
  try {
    prev = Number(fs.readFileSync(peakPath, 'utf8'))
  } catch {
    prev = 0
  }
  if (n > prev) fs.writeFileSync(peakPath, String(n))
  return () => {
    try {
      fs.unlinkSync(file)
    } catch {
      // The temp token is gone; peak already recorded.
    }
  }
}

if (argv[0] !== 'search') {
  process.stderr.write('fake bridge: unknown command\n')
  process.exitCode = 64
  return
}

fs.writeFileSync(path.join(cwd, 'last-argv.json'), JSON.stringify(argv))

const scenario = readScenario()
const query = argv[1] ?? ''
const serial = flag('--serial')
const release = trackInflight()
try {
  if (scenario.waitForWorkers) {
    const arrivals = path.join(cwd, 'arrivals')
    fs.mkdirSync(arrivals, { recursive: true })
    fs.writeFileSync(path.join(arrivals, serial), '')
    const deadline = Date.now() + 5_000
    const pause = new Int32Array(new SharedArrayBuffer(4))
    while (fs.readdirSync(arrivals).length < scenario.waitForWorkers) {
      if (Date.now() >= deadline) throw new Error('expected workers did not reach the search barrier')
      Atomics.wait(pause, 0, 0, 10)
    }
  }
  const holdMs = typeof scenario.holdMs === 'number' ? scenario.holdMs : 0
  if (holdMs > 0) {
    const until = Date.now() + holdMs
    while (Date.now() < until) {
      // Hold the child so overlapping workers can raise peak-inflight.
    }
  }

  if (typeof scenario.unavailableSerial === 'string' && serial === scenario.unavailableSerial) {
    emit({
      ok: false,
      device_unavailable: true,
      error: `--serial ${serial} 不在线。当前在线设备：无。`,
    }, 3)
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

  const blocked = scenario.mode === 'fail'
    || (typeof scenario.failOnQuery === 'string' && query.includes(scenario.failOnQuery))
    || (typeof scenario.failOnSerial === 'string' && serial === scenario.failOnSerial)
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
  if (scenario.mode !== 'noscreenshot') {
    fs.writeFileSync(path.join(runDir, 'result_page.png'), Buffer.from('89504e470d0a1a0a', 'hex'))
  }

  const empty = scenario.mode === 'empty'
  const nocards = scenario.mode === 'nocards'
  const top5 = []
  if (!empty && !nocards) {
    for (let rank = 1; rank <= 5; rank += 1) {
      const card = { rank, title: `得物商品 ${rank}`, price: `¥${100 + rank}`, original_price: '', sales: '' }
      if (scenario.mode === 'badext') {
        const relative = path.join('top5', `rank${rank}.gif`)
        fs.writeFileSync(path.join(runDir, relative), Buffer.from('gif89a', 'utf8'))
        card.image_path = relative
      } else if (scenario.mode === 'missingcrops') {
        card.image_path = path.join('top5', `rank${rank}.jpg`)
      } else if (scenario.mode === 'cropdir') {
        const relative = path.join('top5', `rank${rank}.jpg`)
        fs.mkdirSync(path.join(runDir, relative), { recursive: true })
        card.image_path = relative
      } else if (scenario.mode !== 'nocrops') {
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
    serial: serial ?? '',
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
    serial: serial ?? '',
  }, 0)
} finally {
  release()
}
