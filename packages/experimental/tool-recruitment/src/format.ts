/**
 * UTF-8 byte-bounded model prose and replayable `presentationMeta` formatters
 * for `recruitment_job`, `recruitment_match`, and `recruitment_report`.
 * @module @deepseek-ai/dsh-tool-recruitment/format
 */

import { Buffer } from 'node:buffer'
import { projectCardCandidateRow } from '@deepseek-ai/dsh-recruitment/scoring'
import type {
  CandidateMatchRecord,
  CandidateTier,
  RecruitmentBatchRecord,
  RecruitmentJobRecord,
  RecruitmentPresentationMeta,
} from '@deepseek-ai/dsh-recruitment/types'

const TIER_BADGES: Readonly<Record<CandidateTier, string>> = {
  strong_match: '推荐面试',
  potential: '待定复核',
  unchecked: '待人工核验',
  mismatch: '不匹配',
}

/**
 * Truncate a UTF-8 string on Unicode code-point boundaries so the complete output
 * (including the truncation suffix) never exceeds `maxBytes`.
 * @param text - complete candidate string.
 * @param maxBytes - inclusive UTF-8 byte cap (`>= 1`).
 * @param omittedItems - optional omitted item count included in the notice.
 * @returns bounded string and whether truncation occurred.
 */
export function boundUtf8Text(
  text: string,
  maxBytes: number,
  omittedItems?: number,
): { readonly text: string; readonly truncated: boolean } {
  const budget = Math.max(1, Math.floor(maxBytes))
  if (Buffer.byteLength(text, 'utf8') <= budget) {
    return { text, truncated: false }
  }
  const suffix = omittedItems !== undefined && omittedItems > 0
    ? `\n…[已截断，另有 ${String(omittedItems)} 人未展开，请用 candidateId 或 tier 过滤查询]`
    : '\n…[输出已达字节上限截断]'
  const suffixBytes = Buffer.byteLength(suffix, 'utf8')
  if (suffixBytes >= budget) {
    let tiny = ''
    let used = 0
    for (const ch of text) {
      const charBytes = Buffer.byteLength(ch, 'utf8')
      if (used + charBytes > budget) break
      tiny += ch
      used += charBytes
    }
    return { text: tiny, truncated: true }
  }
  const bodyBudget = budget - suffixBytes
  let prefix = ''
  let used = 0
  for (const ch of text) {
    const charBytes = Buffer.byteLength(ch, 'utf8')
    if (used + charBytes > bodyBudget) break
    prefix += ch
    used += charBytes
  }
  return { text: `${prefix}${suffix}`, truncated: true }
}

/**
 * Format a single persisted job requisition and its structured rubric for the model.
 * @param job - persisted job record.
 * @returns concise Chinese Markdown summary.
 */
export function formatJobDetail(job: RecruitmentJobRecord): string {
  const lines: string[] = [
    `岗位：${job.title}${job.department ? `（${job.department}）` : ''} [jobId=${job.id}, v${String(job.rubricVersion)}, status=${job.status}]`,
  ]
  if (job.rubric.knockouts.length > 0) {
    lines.push('硬性门槛（仅明确反向事实淘汰，未提及转追问）：')
    for (const ko of job.rubric.knockouts) {
      lines.push(`- [${ko.id}] ${ko.label}`)
    }
  }
  lines.push('核心胜任力（85分池）：')
  for (const item of job.rubric.mustHaves) {
    lines.push(`- [${item.id}] ${item.label}（权重 ${String(item.weight)}） | 3分:${item.anchors.level3} | 2分:${item.anchors.level2} | 1分:${item.anchors.level1}`)
  }
  if (job.rubric.bonusItems.length > 0) {
    lines.push('加分项（15分池）：')
    for (const item of job.rubric.bonusItems) {
      lines.push(`- [${item.id}] ${item.label}（权重 ${String(item.weight)}）`)
    }
  }
  if (job.rubric.riskSignals.length > 0) {
    lines.push(`背景关注点：${job.rubric.riskSignals.map(r => r.label).join('；')}`)
  }
  return lines.join('\n')
}

function formatCandidateDetailBlock(candidate: CandidateMatchRecord, rank: number, detailed: boolean): string {
  const scoreText = candidate.totalScore === null ? '待核验' : `${String(candidate.totalScore)}分`
  const header = `${String(rank)}. ${candidate.candidateName} [${TIER_BADGES[candidate.tier]} | ${scoreText}] (${candidate.candidateId}, ${candidate.sourceFileName})`
  const sub = `   履历：${candidate.profileSummary} | 评语：${candidate.summary}`
  const parts = [header, sub]
  if (candidate.strengths.length > 0) {
    parts.push(`   亮点：${candidate.strengths.join('、')}`)
  }
  if (candidate.concerns.length > 0) {
    parts.push(`   关注/待核实：${candidate.concerns.join('；')}`)
  }
  if (candidate.followUpQuestions.length > 0) {
    parts.push(`   建议追问：${candidate.followUpQuestions.slice(0, detailed ? 6 : 2).join(' | ')}`)
  }
  if (detailed) {
    for (const crit of candidate.criteria) {
      const quoteClause = crit.evidenceVerified && crit.quote.length > 0
        ? ` 原文(${crit.location})：「${crit.quote}」`
        : ''
      parts.push(`   - [${crit.label}] ${String(crit.awardedPoints)}/${String(crit.maxPoints)} (L${String(crit.level)}, ${crit.status})：${crit.note}${quoteClause}`)
    }
  }
  return parts.join('\n')
}

/**
 * Render a bounded model-facing batch leaderboard or filtered candidate report.
 * @param params - batch record, selected candidates, byte cap, detail switch, and optional exported `.xlsx` path.
 * @returns bounded text, truncation flag, and omitted candidate count.
 */
export function formatBatchReportText(params: {
  readonly batch: RecruitmentBatchRecord
  readonly candidates: readonly CandidateMatchRecord[]
  readonly maxBytes: number
  readonly detailed: boolean
  readonly exportedPath?: string
}): { readonly text: string; readonly truncated: boolean; readonly omittedCandidates: number } {
  const { batch, candidates, maxBytes, detailed, exportedPath } = params
  const headingLines = [
    `招聘匹配报告：${batch.jobTitle}${batch.department ? `（${batch.department}）` : ''} [batchId=${batch.id}, jobId=${batch.jobId}, 标尺 v${String(batch.rubricVersion)}, 状态=${batch.state}]`,
    `汇总计数：共 ${String(batch.counts.total)} 人 | 推荐面试 ${String(batch.counts.strongMatch)} | 待定复核 ${String(batch.counts.potential)} | 待人工核验 ${String(batch.counts.unchecked)} | 不匹配 ${String(batch.counts.mismatch)}${batch.counts.duplicatesSkipped > 0 ? `（去重跳过 ${String(batch.counts.duplicatesSkipped)} 份）` : ''}`,
  ]
  if (exportedPath !== undefined) {
    headingLines.push(`Excel 初筛汇总表已生成：${exportedPath}（请调用 present 工具交付给用户下载）`)
  }
  if (candidates.length === 0) {
    headingLines.push('当前筛选条件下无匹配候选人。')
    const boundedEmpty = boundUtf8Text(headingLines.join('\n'), maxBytes)
    return { ...boundedEmpty, omittedCandidates: 0 }
  }

  const headerText = headingLines.join('\n')
  const blocks: string[] = [headerText]
  let included = 0
  for (let idx = 0; idx < candidates.length; idx += 1) {
    const candidate = candidates[idx] as CandidateMatchRecord
    const block = formatCandidateDetailBlock(candidate, idx + 1, detailed)
    const tentative = `${blocks.join('\n\n')}\n\n${block}`
    const remainingAfter = candidates.length - (idx + 1)
    const reserveBytes = remainingAfter > 0 ? 140 : 0
    if (included > 0 && Buffer.byteLength(tentative, 'utf8') + reserveBytes > maxBytes) {
      break
    }
    blocks.push(block)
    included += 1
  }
  const omitted = candidates.length - included
  const joined = omitted > 0
    ? `${blocks.join('\n\n')}\n…[已截断，另有 ${String(omitted)} 人未展开，请用 candidateId 或 tier 过滤查询]`
    : blocks.join('\n\n')
  const bounded = boundUtf8Text(joined, maxBytes, omitted)
  return {
    text: bounded.text,
    truncated: bounded.truncated || omitted > 0,
    omittedCandidates: omitted,
  }
}

/**
 * Build replayable `presentationMeta` for a completed or filtered leaderboard card.
 * @param batch - persisted batch record.
 * @param candidates - selected candidates to display in the card (capped at 50 rows).
 * @param exportedPath - optional workspace `.xlsx` path.
 * @returns JSON-compatible `RecruitmentPresentationMeta`.
 */
export function buildLeaderboardMeta(
  batch: RecruitmentBatchRecord,
  candidates: readonly CandidateMatchRecord[],
  exportedPath?: string,
): RecruitmentPresentationMeta {
  const maxCardRows = 50
  const sliced = candidates.slice(0, maxCardRows).map(projectCardCandidateRow)
  return {
    recruitment: {
      kind: 'leaderboard',
      batchId: batch.id,
      jobId: batch.jobId,
      jobTitle: batch.jobTitle,
      department: batch.department,
      rubricVersion: batch.rubricVersion,
      state: batch.state,
      counts: batch.counts,
      ...(exportedPath === undefined ? {} : { exportedPath }),
      ...(candidates.length > maxCardRows ? { truncatedCount: candidates.length - maxCardRows } : {}),
      candidates: sliced,
    },
  }
}
