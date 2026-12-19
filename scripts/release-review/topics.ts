/** Build an evidence packet from the delivery ledger and both Git histories. */
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { root, sha256, type Topic } from './model.ts'

const release = join(root, '.agents/skills/dsh-release')
const releaseDates = z.looseObject({ versions: z.array(z.unknown()) })

/** Read confirmed version ids. Malformed entries are omitted; a missing list fails the packet. */
function confirmedIds(value: unknown): string[] {
  const ids: string[] = []
  for (const note of releaseDates.parse(value).versions) {
    if (typeof note !== 'object' || note === null || !('confirmed' in note) || !('id' in note)) continue
    if (note.confirmed === true && typeof note.id === 'string') ids.push(note.id)
  }
  return ids
}
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
/** @param ref - local Git revision.
 * @returns resolved commit hash.
 */
export const commit = (ref: string) => git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}')
/**
 * @param parent - proposed change.
 * @param child - candidate or delivery revision.
 * @returns whether the revision includes the proposed change.
 */
export function contains(parent: string, child: string) {
  const result = spawnSync('git', ['merge-base', '--is-ancestor', parent, child], { cwd: root })
  if (result.status !== 0 && result.status !== 1) throw Error('无法比较提交，请确认本地历史完整')
  return result.status === 0
}
function suggest(title: string, revision: string): Topic {
  const [head, ...rest] = title.split('：')
  const feature = head ?? title
  const change = rest.join('：') || title
  const ai = /生成|反推|拆分|复刻/.test(title) && !/保存|下载|预览|工单|撤单|目录|查看|找回|导出/.test(change)
  let steps: string[]
  if (/素材库/.test(title)) steps = ['打开输入框的素材入口', '选中已有素材', '展示输入框里的附件']
  else if (/双轨/.test(title)) steps = ['打开视频复刻工作台', '选择已授权的示例订单', '对照原视频与复刻轨道']
  else if (/推荐商品/.test(title)) steps = ['打开罗盘报告', '浏览每日推荐商品', '展开商品详情']
  else steps = ['打开' + feature, '演示“' + change + '”', '停留展示操作结果']
  return {
    id: 'feature-' + sha256(revision + title).slice(0, 10), commit: revision, title, access: '',
    reason: /修复/.test(title) ? '优先写入文字日志，只有能清楚对比修复前后时才建议录制。'
      : '可直接展示“' + change + '”的操作入口和结果，适合短演示。',
    steps, mode: ai ? 'reuse' : 'draft', paid: false,
    entry: title.startsWith('商品套图') ? '打开商品套图' : '隐藏入口，尚无注册体验动作',
    recipe: 'manual', estimate: ai ? '已有匹配成品时约 15–20 秒，缺少成品时先暂停' : '约 10–15 秒，不发起模型任务',
  }
}

/**
 * The log is a suggested baseline. Verify audience access before selection.
 * @param baseRef - explicit live revision, if known.
 * @param candidateRef - locally available candidate revision.
 * @returns changes and pending ledger items to assess.
 */
export function evidence(baseRef?: string, candidateRef = 'HEAD') {
  const log = readFileSync(join(release, 'RELEASE-LOG.md'), 'utf8')
  const recorded = /^## \d{4}-\d\d-\d\d[^\n]*?`([a-f0-9]{7,40})`/m.exec(log)?.[1]
  const pinned = baseRef || recorded
  if (!pinned) throw Error('请显式指定线上提交')
  const base = commit(pinned), candidate = commit(candidateRef)
  const ledger = readFileSync(join(release, 'release-notes-backlog.md'), 'utf8')
  const topics: Topic[] = [], excluded: string[] = []
  for (const line of ledger.split(/\r?\n/)) {
    const [, , ref, title, status] = line.split('|').map(cell => cell.trim())
    if (!ref || !title || status !== '待写' || title === '无') continue
    const match = /^`([a-f0-9]{7,40})`$/.exec(ref)
    const hash = match?.[1]
    if (hash === undefined) { excluded.push(title + ' · 需跨仓确认'); continue }
    let revision: string
    try { revision = commit(hash) } catch { excluded.push(title + ' · 本机缺少提交'); continue }
    if (!contains(revision, candidate)) { excluded.push(title + ' · 未证实在候选中'); continue }
    topics.push(suggest(title, revision))
  }
  const changes = git('log', '--no-merges', '--format=%H %s', base + '..' + candidate, '--',
    'apps/web/src', 'packages/client', 'packages/media', 'packages/experimental', 'packages/bundle/web-app')
  for (const line of changes.split('\n')) {
    const match = /^([a-f0-9]{40}) feat(?:\(([^)]+)\))?!?: (.+)$/.exec(line)
    const sha = match?.[1]
    const subject = match?.[3]
    if (match === null || sha === undefined || subject === undefined || topics.some(t => t.commit === sha)) continue
    topics.push(suggest((match[2] ?? 'Web') + '：' + subject, sha))
  }
  const dates = (revision: string): string[] => {
    const parsed: unknown = JSON.parse(git(
      'show', revision + ':packages/client/ui-release-notes/src/notes/release-notes.json',
    ))
    return confirmedIds(parsed)
  }
  const candidateDates = new Set(dates(candidate))
  const missingHistory = dates(base).filter(date => !candidateDates.has(date))
  const files = git('diff', '--name-status', base, candidate, '--', 'apps/web/src', 'packages')
  return { base, candidate, topics, excluded, changes, files, missingHistory,
    alreadyLive: topics.filter(t => contains(t.commit, base)).map(t => t.id) }
}
