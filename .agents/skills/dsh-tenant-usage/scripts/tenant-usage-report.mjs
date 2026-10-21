#!/usr/bin/env node
/**
 * Read-only tenant usage report. Scans one DSH_HOME or a gateway tenant root
 * (one DSH_HOME per login under it) and counts sessions, user messages, turns,
 * tool / skill calls, models, Image2 jobs, product-set jobs and script-cut
 * tasks per tenant. Only `--out` is written; tenant data is never modified.
 *
 * Usage:
 *   node tenant-usage-report.mjs --tenants <tenantRoot> --out <dir> [--since YYYY-MM-DD] [--until YYYY-MM-DD]
 *   node tenant-usage-report.mjs --home <DSH_HOME> [--name <label>] --out <dir> [...]
 *
 * Requires Node >= 22.15 (zlib zstd).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, relative, resolve, isAbsolute } from 'node:path'
import zlib from 'node:zlib'

const TZ = 'Asia/Shanghai'
const ZSTD_MAGIC = 0xFD2FB528

// ── args ────────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const args = { top: 20 }
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i]
    const value = () => {
      const v = argv[++i]
      if (v === undefined) fail(`${key} needs a value`)
      return v
    }
    if (key === '--tenants') args.tenants = value()
    else if (key === '--home') args.home = value()
    else if (key === '--name') args.name = value()
    else if (key === '--out') args.out = value()
    else if (key === '--since') args.since = dayStart(value(), key)
    else if (key === '--until') args.until = dayStart(value(), key) + 86_400_000
    else if (key === '--top') args.top = Number(value())
    else if (key === '-h' || key === '--help') {
      process.stdout.write(readFileSync(new URL(import.meta.url), 'utf8').split('*/')[0] + '*/\n')
      process.exit(0)
    } else fail(`unknown argument ${key}`)
  }
  if ((args.tenants === undefined) === (args.home === undefined)) fail('pass exactly one of --tenants or --home')
  return args
}

/** Midnight of a YYYY-MM-DD day in Asia/Shanghai, as epoch ms. */
function dayStart(day, flag) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) fail(`${flag} must be YYYY-MM-DD`)
  return Date.parse(`${day}T00:00:00+08:00`)
}

function fail(message) {
  process.stderr.write(`tenant-usage-report: ${message}\n`)
  process.exit(2)
}

// ── zstd session logs ───────────────────────────────────────────────────────

/**
 * Split a concatenated-frame session log into complete frames, mirroring
 * session-persistence-jsonl's scanZstdFrames; a torn final frame is dropped.
 */
function zstdFrames(buffer) {
  const frames = []
  let offset = 0
  while (offset < buffer.length) {
    const start = offset
    if (buffer.length - offset < 5) return { frames, torn: true }
    if (buffer.readUInt32LE(offset) !== ZSTD_MAGIC) throw new Error(`invalid frame magic at byte ${offset}`)
    offset += 4
    const descriptor = buffer.readUInt8(offset)
    offset += 1
    const contentSizeFlag = descriptor >>> 6
    const singleSegment = (descriptor & 0x20) !== 0
    const checksum = (descriptor & 0x04) !== 0
    const dictionaryFlag = descriptor & 0x03
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag
    const contentSizeBytes = contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : 1 << contentSizeFlag
    offset += (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes
    for (;;) {
      if (buffer.length - offset < 3) return { frames, torn: true }
      const blockHeader = buffer.readUIntLE(offset, 3)
      offset += 3
      const blockType = (blockHeader >>> 1) & 0x03
      offset += blockType === 0x01 ? 1 : blockHeader >>> 3
      if (offset > buffer.length) return { frames, torn: true }
      if ((blockHeader & 1) !== 0) break
    }
    if (checksum) offset += 4
    if (offset > buffer.length) return { frames, torn: true }
    frames.push(buffer.subarray(start, offset))
  }
  return { frames, torn: false }
}

/** Decode a session log file into parsed events (plain `.jsonl` or `.jsonl.zstd`). */
function readSessionLog(file, warnings) {
  const raw = readFileSync(file)
  let text
  if (file.endsWith('.zstd')) {
    const { frames, torn } = zstdFrames(raw)
    if (torn) warnings.push(`${file}: torn final frame skipped`)
    text = frames.map(frame => zlib.zstdDecompressSync(frame).toString('utf8')).join('')
  } else text = raw.toString('utf8')
  const events = []
  for (const line of text.split('\n')) {
    if (line === '') continue
    try {
      events.push(JSON.parse(line))
    } catch {
      warnings.push(`${file}: unparsable line skipped`)
    }
  }
  return events
}

/** Highest-version session log in every session directory below `root`. */
function findSessionLogs(root) {
  const best = new Map()
  const walk = dir => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      const match = entry.isFile() && /^session\.v(\d+)\.jsonl(\.zstd)?$/.exec(entry.name)
      if (!match) continue
      const version = Number(match[1])
      const current = best.get(dir)
      if (current === undefined || version > current.version) best.set(dir, { file: path, version })
    }
  }
  walk(root)
  return [...best.values()]
}

// ── counting ────────────────────────────────────────────────────────────────

function newTenant(name, home) {
  return {
    name, home,
    sessions: 0, forks: 0, subagentSessions: 0,
    userMessages: 0, turns: 0, toolCalls: 0, toolErrors: 0,
    activeDays: new Set(), firstActive: undefined, lastActive: undefined,
    image2Jobs: 0, image2Images: 0, image2Failed: 0,
    productOk: 0, productFailed: 0, productOther: 0,
    scriptCutTasks: 0,
    sessionVersions: {},
    /** `category\u0000feature` → { count, errors } */
    features: new Map(),
  }
}

function bump(tenant, category, feature, count = 1, errors = 0) {
  const key = `${category}\u0000${feature}`
  const entry = tenant.features.get(key) ?? { count: 0, errors: 0 }
  entry.count += count
  entry.errors += errors
  tenant.features.set(key, entry)
}

function inWindow(time, args) {
  if (typeof time !== 'number') return false
  return (args.since === undefined || time >= args.since) && (args.until === undefined || time < args.until)
}

function markActive(tenant, time) {
  tenant.activeDays.add(formatTime(time).slice(0, 10))
  if (tenant.firstActive === undefined || time < tenant.firstActive) tenant.firstActive = time
  if (tenant.lastActive === undefined || time > tenant.lastActive) tenant.lastActive = time
}

/** Name a tool call; `skill` calls are split out by the loaded skill. */
function toolFeature(data) {
  if (data.name === 'skill') {
    try {
      const name = JSON.parse(data.arguments ?? '{}').name
      if (typeof name === 'string') return ['技能', name]
    } catch { /* fall through to the bare tool */ }
  }
  return ['工具', String(data.name)]
}

function countSession(tenant, file, version, args, warnings) {
  const events = readSessionLog(file, warnings)
  const header = events[0]
  if (header?.type !== 'session') {
    warnings.push(`${file}: missing session header`)
    return
  }
  tenant.sessionVersions[`v${version}`] = (tenant.sessionVersions[`v${version}`] ?? 0) + 1
  const depth = header.delegationDepth ?? 0
  if (depth > 0) {
    if (inWindow(header.createdAt, args)) tenant.subagentSessions++
    return
  }
  if (inWindow(header.createdAt, args)) {
    tenant.sessions++
    if (header.isSeeded) tenant.forks++
    if (header.agentPreset) bump(tenant, '会话预设', header.agentPreset)
  }

  // A fork carries its parent's events up to the inherited end-seed marker.
  let from = 1
  if (header.isSeeded) {
    const marker = events.findIndex(e => e.type === 'session/end-seed' && e.data?.inherited === true)
    if (marker < 0) warnings.push(`${file}: forked session without inherited marker; counted in full`)
    else from = marker + 1
  }

  const callFeature = new Map()
  let model
  let turnWaitingForModel = false
  const countTurnModel = () => {
    if (turnWaitingForModel && model !== undefined) {
      bump(tenant, '模型', model)
      turnWaitingForModel = false
    }
  }
  for (let i = from; i < events.length; i++) {
    const event = events[i]
    const data = event.data ?? {}
    if (event.type === 'request/header') {
      const config = data.header?.config
      if (config?.model) model = `${config.provider ?? '?'}/${config.model}`
      countTurnModel()
      continue
    }
    if (!inWindow(event.time, args)) continue
    switch (event.type) {
      case 'turn/start':
        countTurnModel()
        tenant.turns++
        turnWaitingForModel = true
        break
      case 'user/message':
        if (data.source?.kind === 'user') {
          tenant.userMessages++
          markActive(tenant, event.time)
        }
        break
      case 'tool/call': {
        const [category, feature] = toolFeature(data)
        callFeature.set(data.callId, [category, feature])
        tenant.toolCalls++
        bump(tenant, category, feature)
        break
      }
      case 'tool/result': {
        const target = callFeature.get(data.message?.toolCallId)
        if (data.message?.isError === true && target !== undefined) {
          tenant.toolErrors++
          bump(tenant, target[0], target[1], 0, 1)
        }
        break
      }
    }
  }
  countTurnModel()
}

/** Read a Cordis storage unit file (`{ unit, global, tables }`); missing → undefined. */
function readStorage(home, name, warnings) {
  const file = join(home, 'storages', `${name}.json`)
  if (!existsSync(file)) return undefined
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    warnings.push(`${file}: ${error.message}`)
    return undefined
  }
}

function countImage2(tenant, args, warnings) {
  const jobs = readStorage(tenant.home, 'image2_history', warnings)?.tables?.jobs ?? {}
  for (const job of Object.values(jobs)) {
    if (!inWindow(job.createdAt, args)) continue
    tenant.image2Jobs++
    tenant.image2Images += job.snapshot?.succeeded ?? 0
    tenant.image2Failed += job.snapshot?.failed ?? 0
    const model = job.model?.model ?? job.snapshot?.model ?? '?'
    bump(tenant, 'Image2模型', model, 1, (job.snapshot?.succeeded ?? 0) === 0 ? 1 : 0)
    if (job.aspectRatio) bump(tenant, 'Image2比例', job.aspectRatio)
    markActive(tenant, job.createdAt)
  }
}

function countProductJobs(tenant, args, warnings) {
  const jobs = readStorage(tenant.home, 'product_jobs', warnings)?.tables?.jobs ?? {}
  for (const job of Object.values(jobs)) {
    if (!inWindow(job.startedAt, args)) continue
    const failed = job.status === 'failed'
    if (job.status === 'completed') tenant.productOk++
    else if (failed) tenant.productFailed++
    else tenant.productOther++
    bump(tenant, '商品套图模板', job.request?.workflowId ?? '?', 1, failed ? 1 : 0)
    bump(tenant, '商品套图范围', job.request?.range ?? '?')
    bump(tenant, '商品套图状态', job.status ?? '?')
    markActive(tenant, job.startedAt)
  }
}

function countScriptCut(tenant, args, warnings) {
  const root = join(tenant.home, 'script-cut')
  if (!existsSync(root)) return
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const file = join(root, entry.name, 'task.json')
    if (!entry.isDirectory() || !existsSync(file)) continue
    let task
    try {
      task = JSON.parse(readFileSync(file, 'utf8'))
    } catch (error) {
      warnings.push(`${file}: ${error.message}`)
      continue
    }
    const created = Date.parse(task.createdAt)
    if (!inWindow(created, args)) continue
    tenant.scriptCutTasks++
    bump(tenant, '剪辑模式', task.mode ?? '?', 1, task.stage === 'failed' || task.error ? 1 : 0)
    bump(tenant, '剪辑阶段', task.stage ?? '?')
    markActive(tenant, created)
  }
}

function scanTenant(name, home, args, warnings) {
  const tenant = newTenant(name, home)
  for (const { file, version } of findSessionLogs(join(home, 'sessions'))) {
    try {
      countSession(tenant, file, version, args, warnings)
    } catch (error) {
      warnings.push(`${file}: ${error.message}`)
    }
  }
  countImage2(tenant, args, warnings)
  countProductJobs(tenant, args, warnings)
  countScriptCut(tenant, args, warnings)
  return tenant
}

// ── output ──────────────────────────────────────────────────────────────────

function formatTime(ms) {
  return ms === undefined ? '' : new Date(ms).toLocaleString('sv-SE', { timeZone: TZ })
}

function csv(rows) {
  const cell = value => {
    const text = value === undefined || value === null ? '' : String(value)
    return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
  }
  // BOM so Excel opens the Chinese headers as UTF-8.
  return '﻿' + rows.map(row => row.map(cell).join(',')).join('\r\n') + '\r\n'
}

function topTools(tenant, n) {
  return [...tenant.features.entries()]
    .filter(([key]) => key.startsWith('工具\u0000') || key.startsWith('技能\u0000'))
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, n)
    .map(([key, { count }]) => `${key.split('\u0000')[1]}(${count})`)
    .join(' ')
}

function summaryRow(t) {
  return {
    租户: t.name,
    新建会话: t.sessions,
    其中分叉: t.forks,
    子代理会话: t.subagentSessions,
    用户消息: t.userMessages,
    对话轮次: t.turns,
    活跃天数: t.activeDays.size,
    首次活跃: formatTime(t.firstActive),
    最后活跃: formatTime(t.lastActive),
    工具调用: t.toolCalls,
    工具出错: t.toolErrors,
    Image2任务: t.image2Jobs,
    Image2出图: t.image2Images,
    商品套图成功: t.productOk,
    商品套图失败: t.productFailed,
    剪辑任务: t.scriptCutTasks,
    常用工具Top5: topTools(t, 5),
  }
}

function main() {
  if (typeof zlib.zstdDecompressSync !== 'function') fail(`Node ${process.version} has no zstd; use Node >= 22.15`)
  const args = parseArgs(process.argv.slice(2))
  const warnings = []

  let homes
  if (args.home !== undefined) {
    const home = resolve(args.home)
    homes = [[args.name ?? basename(home), home]]
  } else {
    const root = resolve(args.tenants)
    homes = readdirSync(root, { withFileTypes: true })
      .filter(e => e.isDirectory() && !e.name.startsWith('.')
        && (existsSync(join(root, e.name, 'sessions')) || existsSync(join(root, e.name, 'storages'))))
      .map(e => [e.name, join(root, e.name)])
  }

  const scanned = args.home ?? args.tenants
  const out = resolve(args.out ?? `tenant-usage-${new Date().toISOString().slice(0, 10)}`)
  const inside = relative(resolve(scanned), out)
  if (inside === '' || (!inside.startsWith('..') && !isAbsolute(inside))) fail('--out must not be inside the scanned data directory')

  const started = Date.now()
  const tenants = homes.map(([name, home]) => {
    process.stderr.write(`scanning ${name} ...\n`)
    return scanTenant(name, home, args, warnings)
  })
  tenants.sort((a, b) => b.userMessages - a.userMessages || b.toolCalls - a.toolCalls)

  mkdirSync(out, { recursive: true })
  const summary = tenants.map(summaryRow)
  const headers = Object.keys(summaryRow(newTenant('', '')))
  writeFileSync(join(out, 'summary.csv'), csv([headers, ...summary.map(r => headers.map(h => r[h]))]))

  const featureRows = []
  const totals = new Map()
  for (const t of tenants) {
    for (const [key, { count, errors }] of t.features) {
      const [category, feature] = key.split('\u0000')
      featureRows.push([t.name, category, feature, count, errors])
      const total = totals.get(key) ?? { category, feature, count: 0, errors: 0, tenants: 0 }
      total.count += count
      total.errors += errors
      if (count > 0) total.tenants++
      totals.set(key, total)
    }
  }
  featureRows.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]) || b[3] - a[3])
  writeFileSync(join(out, 'features-by-tenant.csv'), csv([['租户', '类别', '功能', '次数', '出错'], ...featureRows]))
  const totalRows = [...totals.values()].sort((a, b) => a.category.localeCompare(b.category) || b.count - a.count)
  writeFileSync(join(out, 'features-total.csv'), csv([
    ['类别', '功能', '总次数', '出错', '使用租户数'],
    ...totalRows.map(r => [r.category, r.feature, r.count, r.errors, r.tenants]),
  ]))

  const window = { since: formatTime(args.since), until: formatTime(args.until) }
  writeFileSync(join(out, 'report.json'), JSON.stringify({
    generatedAt: formatTime(Date.now()),
    scanned: resolve(scanned),
    window,
    tenants: tenants.map(t => ({
      ...summaryRow(t),
      sessionLogVersions: t.sessionVersions,
      features: Object.fromEntries([...t.features].map(([k, v]) => [k.replace('\u0000', ':'), v])),
    })),
    warnings,
  }, null, 2))

  const range = `${window.since || '最早'} ~ ${window.until || '现在'}`
  console.log(`\n租户 ${tenants.length} 个，时间范围 ${range}，耗时 ${((Date.now() - started) / 1000).toFixed(1)}s`)
  console.table(summary.map(({ 首次活跃, 常用工具Top5, ...rest }) => rest))
  console.log(`\n全体租户最常用的工具 / 技能（前 ${args.top}）：`)
  console.table(totalRows
    .filter(r => r.category === '工具' || r.category === '技能')
    .sort((a, b) => b.count - a.count)
    .slice(0, args.top)
    .map(r => ({ 类别: r.category, 功能: r.feature, 总次数: r.count, 出错: r.errors, 使用租户数: r.tenants })))
  if (warnings.length > 0) console.log(`\n${warnings.length} 条警告，详见 report.json 的 warnings`)
  console.log(`\n已写出：${out}\n  summary.csv / features-by-tenant.csv / features-total.csv / report.json`)
}

main()
