/** Per-feature decisions and immutable, allow-listed export snapshots. */
import { mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { inspect, mediaDir, save, sha256, verdict, type Item, type Project, type Snapshot, type Topic } from './model.ts'

/**
 * @param p - owning project.
 * @param row - affected revision.
 * @param event - transition recorded in the private log.
 * @param reason - publisher feedback.
 * @param snapshot - public payload and hashes when available.
 */
export function log(p: Project, row: Item, event: string, reason = '', snapshot?: Snapshot) {
  p.log.push({ date: p.date, candidate: p.candidate, at: new Date().toISOString(), id: row.topic.id,
    revision: row.revision, event, reason, ...(snapshot ? { snapshot } : {}) })
}
/**
 * @param p - owning project.
 * @param topics - suggestions with audience evidence.
 * @param ids - complete publisher selection in display order.
 */
export function choose(p: Project, topics: Topic[], ids: string[]) {
  if (new Set(ids).size !== ids.length) throw Error('选题不能重复')
  if (p.items.some(item => item.state === 'recording')) throw Error('请先处理尚未结束的录制')
  const selected = ids.map((id) => {
    const topic = topics.find(t => t.id === id)
    if (!topic?.access.trim()) throw Error(id + ' 缺少目标用户可用的证据')
    if (topic.paid !== (topic.mode === 'live')) throw Error('只有实录可以声明模型费用，实录必须明确标记费用')
    if (topic.recipe === 'product-set' && id !== 'product-set') throw Error('商品套图脚本只适用于 product-set')
    const old = p.items.find(item => item.topic.id === id)
    if (old && JSON.stringify(old.topic) === JSON.stringify(topic)) return old
    const row: Item = { topic, revision: (old?.revision ?? 0) + 1, state: 'selected' }
    log(p, row, 'selected')
    return row
  })
  for (const row of p.items) if (!ids.includes(row.topic.id)) log(p, row, 'deselected')
  p.items = selected
  p.selected = true
}

/**
 * @param p - owning project.
 * @param row - selected topic whose previous decision must expire.
 * @param path - completed take with a single announcement page.
 */
export function attach(p: Project, row: Item, path: string) {
  const next: Item = { topic: row.topic, revision: row.revision + 1, take: resolve(path), state: 'pending' }
  const snapshot = inspect(p, next)
  delete row.preview
  Object.assign(row, next, { identity: snapshot.digest })
  log(p, row, 'attached', '', snapshot)
}

/**
 * @param p - owning project.
 * @param row - feature to compare against its last known files.
 * @returns the current snapshot or a local reason for omission.
 */
export function refresh(p: Project, row: Item) {
  if (row.state === 'recording') return { error: '尚未核对中断的录制' }
  if (!row.take) return { error: '尚无成片' }
  let current: Snapshot
  try { current = inspect(p, row) } catch (error) {
    if (row.identity) {
      log(p, row, 'unavailable')
      row.state = 'pending'
      delete row.identity
      delete row.preview
    }
    return { error: error instanceof Error ? error.message : '素材不可用' }
  }
  if (current.digest !== row.identity) {
    row.state = 'pending'
    delete row.preview
    row.identity = current.digest
    log(p, row, 'changed', '', current)
  }
  return { current }
}

/**
 * @param p - owning project.
 * @param row - selected feature.
 * @param choice - explicit publisher verdict.
 * @param expected - digest from the preview the publisher saw.
 * @param reason - required rework feedback.
 */
export function decide(p: Project, row: Item, choice: string, expected: string, reason: string) {
  if (row.state === 'recording') throw Error('请先核对录制任务')
  const action = verdict.parse(choice)
  const { current } = refresh(p, row)
  if (!current && action !== 'skip') throw Error('没有可审核的成片')
  if (current && (current.digest !== expected || row.preview !== current.digest)) throw Error('请预览最新版本并核对完整摘要')
  if (!current && expected !== 'none') throw Error('无成片时请使用 none')
  if (action === 'rework' && !reason.trim()) throw Error('请填写返工要求')
  row.state = action
  log(p, row, action, reason, current)
}

/**
 * @param p - ordered selection and its decision history.
 * @param dir - private project directory.
 * @param purpose - previews may include pending media, exports require approval.
 * @returns a fresh directory containing only referenced media and its manifest.
 */
export function snapshot(p: Project, dir: string, purpose: 'preview' | 'export') {
  if (!p.selected) throw Error('尚未确认选题')
  const folder = mkdtempSync(join(dir, '.building-'))
  const pages: Snapshot['page'][] = []
  const manifest: { id: string; digest: string }[] = []
  const omitted: string[] = []
  for (const row of p.items) {
    const { current } = refresh(p, row)
    const latest = p.log.findLast(event => event.id === row.topic.id)
    const approved = row.state === 'approve' && row.identity === current?.digest
      && latest?.event === 'approve' && latest.snapshot?.digest === current?.digest
    if (!current || !row.take || row.state === 'skip' || (purpose === 'export' && !approved)) {
      omitted.push(row.topic.id)
      continue
    }
    const source = mediaDir(row.take, p.date, row.topic.id)
    const dest = join(folder, 'release-media', p.date, row.topic.id)
    mkdirSync(dest, { recursive: true })
    for (const [name, hash] of Object.entries(current.files)) {
      const bytes = readFileSync(join(source, name))
      if (sha256(bytes) !== hash) throw Error('复制期间素材发生变化，请重新审核')
      writeFileSync(join(dest, name), bytes, { flag: 'wx' })
    }
    pages.push(current.page)
    manifest.push({ id: row.topic.id, digest: current.digest })
  }
  const entries = pages.length ? [{ date: p.date, mode: p.layout, pages }] : []
  save(join(folder, 'release-demos.json'), entries)
  if (purpose === 'preview') save(join(folder, 'review.json'), { manifest, omitted })
  const output = join(dir, purpose + '-' + folder.slice(-6))
  renameSync(folder, output)
  return { output, entries, manifest, omitted }
}
