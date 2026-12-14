/** Local publisher commands. Decisions are explicit and never deploy a release. */
import { fork, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { json, layout, project, root, save, topicsSchema, work, type Item, type Project } from './model.ts'
import { commit, contains, evidence } from './topics.ts'
import { attach, choose, decide, log, refresh, snapshot } from './review.ts'

const [command, target, ...args] = process.argv.slice(2)
const dir = resolve(target || '.')
const file = join(dir, 'project.json')
const topics = join(dir, 'topics.json')
function arg(index: number) {
  const value = args[index]
  if (!value) throw Error('缺少参数，请查看 scripts/release-review/README.zh.md')
  return value
}

function update<T>(change: (p: Project) => T): T {
  if (!existsSync(file)) throw Error('找不到审核项目，请传入 plan 返回的目录')
  const lock = new DatabaseSync(join(dir, 'lock.sqlite'))
  try {
    lock.exec('PRAGMA busy_timeout=4000; BEGIN IMMEDIATE')
    const p = project.parse(json(file))
    for (const item of p.items) refresh(p, item)
    save(file, p)
    const result = change(p)
    save(file, project.parse(p))
    return result
  } finally { lock.close() }
}

function selected(p: Project, id: string) {
  const item = p.items.find(row => row.topic.id === id)
  if (!item) throw Error('未选中该项 ' + id)
  return item
}

function plan() {
  const studio = command === 'studio'
  const packet = studio ? evidence(target, args[0]) : evidence(args[0], args[1])
  const date = studio ? new Date().toLocaleDateString('sv-SE') : target
  const p = project.parse({ base: packet.base, candidate: packet.candidate, date,
    layout: 'card', selected: false, items: [], log: [] })
  mkdirSync(work, { recursive: true })
  const folder = mkdtempSync(join(work, p.date + '-'))
  if (studio) save(join(folder, 'batch.json'), { key:'studio-' + p.candidate.slice(0,12) + '-' + folder.slice(-6).toLowerCase() })
  save(join(folder, 'evidence.json'), packet)
  save(join(folder, 'topics.json'), packet.topics)
  save(join(folder, 'project.json'), p)
  console.log('审核项目', folder)
  console.log('线上基准', p.base, '候选', p.candidate)
  if (packet.missingHistory.length) console.warn('候选缺少已发布公告，发布前需核对', packet.missingHistory)
  console.log('待确认开放范围', packet.topics.map(t => [t.id, t.title]))
}

function preview() {
  const batch = update((p) => {
    if (p.candidate !== commit('HEAD')) throw Error('请在所选候选提交上启动预览')
    return snapshot(p, dir, 'preview')
  })
  if (!batch.entries.length) throw Error('暂无可预览的样片')
  const child = fork(join(import.meta.dirname, 'preview.mjs'), [batch.output], {
    cwd: root, execArgv: ['--import', 'tsx/esm'], silent: true,
  })
  child.stdout?.resume()
  child.stderr?.pipe(process.stderr)
  let ready = false
  child.once('message', (url) => {
    try {
      if (typeof url !== 'string' || !/^http:\/\/127\.0\.0\.1:\d+\/\?token=\S+$/.test(url)) throw Error('预览地址无效')
      update((p) => {
        for (const entry of batch.manifest) {
          const row = selected(p, entry.id)
          if (row.identity !== entry.digest) throw Error('预览启动期间内容发生变化')
          row.preview = entry.digest
        }
      })
      ready = true
      console.log('本机审核', url)
      console.log(JSON.stringify(batch.manifest))
    } catch (error) {
      child.disconnect()
      console.error(error)
      process.exitCode = 1
    }
  })
  child.on('error', (error) => { console.error(error.message); process.exitCode = 1 })
  child.once('exit', () => { if (!ready) process.exitCode = 1 })
  const stop = () => { if (child.connected) child.disconnect() }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}

function produce(p: Project, item: Item) {
  if (p.candidate !== commit('HEAD')) throw Error('当前检出与候选不一致')
  if (item.topic.recipe !== 'product-set') throw Error('本项需要按选题步骤制作后使用 attach 导入')
  if (item.state !== 'selected' && item.state !== 'rework') throw Error('禁止重复录制，请先核对现有成片或中断任务')
  const flags = args.slice(1)
  const mode = item.topic.mode
  if (flags.some(flag => !['--input', '--reuse', '--allow-paid', '--speed', '--recut'].includes(flag) && flag.startsWith('-'))) {
    throw Error('未知录制参数')
  }
  const recut = flags[0] === '--recut'
  if (recut && (!item.take || resolve(flags[1] ?? '') !== resolve(item.take, '..') || flags.includes('--allow-paid'))) {
    throw Error('只可重剪本项上一次录制，重剪无需付费授权')
  }
  if (!recut && (flags.includes('--reuse') !== (mode === 'reuse') || flags.includes('--allow-paid') !== (mode === 'live'))) {
    throw Error('请按确认的模式提供复用来源或付费授权')
  }
  const old = item.state
  item.state = 'recording'
  log(p, item, 'recording', recut ? 'recut' : mode)
  save(file, p)
  const child = spawnSync(process.execPath, [join(root, 'apps/web/scripts/release-demo/index.ts'),
    ...flags, '--date', p.date, '--layout', p.layout, ...(!recut && mode === 'live' ? ['--live'] : [])],
  { cwd: root, encoding: 'utf8', windowsHide: true })
  const matched = /^公告草稿 (.+)$/m.exec(child.stdout)
  const path = matched === null ? undefined : matched[1]
  if (child.status !== 0 || !path) {
    console.error(child.stdout, child.stderr)
    if (mode !== 'live' || recut) {
      item.state = old
      log(p, item, 'failed')
      save(file, p)
    }
    throw Error('录制未完成，请核对输出目录和任务状态，未自动重试')
  }
  attach(p, item, resolve(path, '..'))
  console.log(child.stdout)
}

function run(p: Project) {
  switch (command) {
    case 'recommend': {
      const list = topicsSchema.parse(json(topics))
      const ready = list.filter(t => t.access.trim() && contains(t.commit, p.candidate))
      save(join(dir, 'recommendations.json'), ready)
      console.log(JSON.stringify(ready, null, 2))
      break
    }
    case 'select': {
      const list = topicsSchema.parse(json(topics))
      if (!args.length || (args.includes('--none') && args.length !== 1)) throw Error('请选择功能 ID 或单独传 --none')
      const ids = args[0] === '--none' ? [] : args
      for (const topic of list.filter(t => ids.includes(t.id))) {
        if (!contains(topic.commit, p.candidate)) throw Error('选题不在候选版本中 ' + topic.id)
      }
      choose(p, list, ids)
      break
    }
    case 'layout': p.layout = layout.parse(arg(0)); break
    case 'attach': attach(p, selected(p, arg(0)), arg(1)); break
    case 'produce': produce(p, selected(p, arg(0))); break
    case 'decide': decide(p, selected(p, arg(0)), arg(1), arg(2), args.slice(3).join(' ')); break
    case 'resume': {
      const row = selected(p, arg(0))
      if (row.state !== 'recording' || arg(1) !== '--resolved') throw Error('只用于已人工核对的中断任务')
      row.state = row.take ? 'rework' : 'selected'
      log(p, row, 'resolved', arg(2))
      break
    }
    case 'export': {
      const batch = snapshot(p, dir, 'export')
      console.log('仅本机导出', batch.output, '保留文字', batch.omitted)
      break
    }
    case 'status': break
    default: throw Error('使用 plan / recommend / select / layout / produce / attach / preview / decide / status / resume / export')
  }
  console.log(JSON.stringify({ date: p.date, candidate: p.candidate, layout: p.layout, selected: p.selected,
    items: p.items.map(row => ({ id: row.topic.id, state: row.state, revision: row.revision, digest: row.identity,
      previewed: Boolean(row.preview && row.preview === row.identity), take: row.take, error: refresh(p, row).error })) }, null, 2))
}
try {
  if (command === 'plan' || command === 'studio') plan()
  else if (command === 'preview') preview()
  else update(run)
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
