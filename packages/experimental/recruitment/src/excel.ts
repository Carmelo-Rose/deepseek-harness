/**
 * Two-sheet `.xlsx` screening export (`exceljs`) confined to the Session working directory.
 * @module @deepseek-ai/dsh-recruitment/excel
 */

import { Buffer } from 'node:buffer'
import ExcelJS from 'exceljs'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import type { FileSystem } from '@deepseek-ai/dsh-fs'
import { errorMessageOf, RecruitmentError } from './error.ts'
import type { CandidateTier, RecruitmentBatchRecord } from './types.ts'

const TIER_LABELS_ZH: Readonly<Record<CandidateTier, string>> = {
  strong_match: '推荐面试',
  potential: '待定复核',
  unchecked: '待人工核验',
  mismatch: '不匹配',
}

/**
 * Render a completed or partial {@link RecruitmentBatchRecord} into an `.xlsx` byte buffer.
 * @param batch - batch record containing candidates and the frozen rubric snapshot.
 * @returns complete `.xlsx` binary buffer.
 */
export async function buildRecruitmentWorkbookBytes(batch: RecruitmentBatchRecord): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'DeepSeek Harness Recruitment'
  workbook.created = new Date(batch.createdAtMs)

  const rankSheet = workbook.addWorksheet('候选人初筛排行榜', {
    views: [{ state: 'frozen', ySplit: 1 }],
  })
  rankSheet.columns = [
    { header: '排名', key: 'rank', width: 8 },
    { header: '姓名', key: 'name', width: 16 },
    { header: '分档建议', key: 'tier', width: 14 },
    { header: '总分 (0-100)', key: 'score', width: 14 },
    { header: '核心项 (85)', key: 'mustScore', width: 14 },
    { header: '加分项 (15)', key: 'bonusScore', width: 14 },
    { header: '硬门槛状态', key: 'knockout', width: 16 },
    { header: '履历摘要', key: 'profile', width: 28 },
    { header: '核心匹配亮点', key: 'strengths', width: 28 },
    { header: '待确认风险与缺口', key: 'concerns', width: 32 },
    { header: '建议电话初筛追问', key: 'questions', width: 42 },
    { header: '原文证据摘录', key: 'quotes', width: 48 },
    { header: '初筛评语', key: 'summary', width: 36 },
    { header: '来源文件', key: 'sourceFile', width: 24 },
  ]
  rankSheet.getRow(1).font = { bold: true }

  batch.candidates.forEach((candidate, idx) => {
    const quotesText = candidate.criteria
      .filter(item => item.evidenceVerified && item.quote.length > 0)
      .map(item => `[${item.label} ${String(item.awardedPoints)}/${String(item.maxPoints)} @ ${item.location}] ${item.quote}`)
      .join('\n')
    const knockoutLabel = candidate.tier === 'unchecked'
      ? '待核验'
      : candidate.knockoutTriggered
        ? '触发一票否决'
        : '未触发否决'
    const row = rankSheet.addRow({
      rank: idx + 1,
      name: candidate.candidateName,
      tier: TIER_LABELS_ZH[candidate.tier],
      score: candidate.totalScore === null ? '待核验' : candidate.totalScore,
      mustScore: candidate.tier === 'unchecked' ? '-' : candidate.mustHaveScore,
      bonusScore: candidate.tier === 'unchecked' ? '-' : candidate.bonusScore,
      knockout: knockoutLabel,
      profile: candidate.profileSummary,
      strengths: candidate.strengths.join('；'),
      concerns: candidate.concerns.join('；'),
      questions: candidate.followUpQuestions.map((q, qIdx) => `${String(qIdx + 1)}. ${q}`).join('\n'),
      quotes: quotesText,
      summary: candidate.summary,
      sourceFile: candidate.sourceFileName,
    })
    row.alignment = { vertical: 'top', wrapText: true }
  })

  const rubricSheet = workbook.addWorksheet('评分标尺快照', {
    views: [{ state: 'frozen', ySplit: 1 }],
  })
  rubricSheet.columns = [
    { header: '类别', key: 'category', width: 16 },
    { header: '维度ID', key: 'id', width: 18 },
    { header: '要求与维度名称', key: 'label', width: 28 },
    { header: '权重', key: 'weight', width: 10 },
    { header: '3分锚点（主导落地/量化产出）', key: 'level3', width: 34 },
    { header: '2分锚点（独立负责核心模块）', key: 'level2', width: 34 },
    { header: '1分锚点（基础了解/辅助参与）', key: 'level1', width: 34 },
  ]
  rubricSheet.getRow(1).font = { bold: true }

  const titleLabel = batch.department.length > 0 ? `${batch.jobTitle}（${batch.department}）` : batch.jobTitle
  rubricSheet.addRow({
    category: '岗位信息',
    id: batch.jobId,
    label: `${titleLabel} — 标尺 v${String(batch.rubricVersion)}`,
    weight: '',
    level3: '',
    level2: '',
    level1: '',
  })

  for (const ko of batch.rubricSnapshot.knockouts) {
    rubricSheet.addRow({
      category: '硬性门槛',
      id: ko.id,
      label: ko.label,
      weight: '一票否决',
      level3: ko.verificationQuestion ?? '简历未提及时转为追问，仅明确反向事实淘汰',
      level2: '',
      level1: '',
    })
  }
  for (const item of batch.rubricSnapshot.mustHaves) {
    rubricSheet.addRow({
      category: '核心胜任力 (85分池)',
      id: item.id,
      label: item.label,
      weight: item.weight,
      level3: item.anchors.level3,
      level2: item.anchors.level2,
      level1: item.anchors.level1,
    })
  }
  for (const item of batch.rubricSnapshot.bonusItems) {
    rubricSheet.addRow({
      category: '加分项 (15分池)',
      id: item.id,
      label: item.label,
      weight: item.weight,
      level3: item.anchors.level3,
      level2: item.anchors.level2,
      level1: item.anchors.level1,
    })
  }
  for (const risk of batch.rubricSnapshot.riskSignals) {
    rubricSheet.addRow({
      category: '背景关注点',
      id: risk.id,
      label: risk.label,
      weight: '核实项',
      level3: '',
      level2: '',
      level1: '',
    })
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer()
  return Buffer.from(arrayBuffer)
}

/**
 * Write a screening batch `.xlsx` file atomically inside the Session workspace so `present` can deliver it.
 * @param params - filesystem service, optional Session `cwd`, batch record, optional relative path, and signal.
 * @returns workspace display path and byte size of the written `.xlsx` file.
 */
export async function exportRecruitmentBatchXlsx(params: {
  readonly fs: FileSystem
  readonly cwd?: string | undefined
  readonly batch: RecruitmentBatchRecord
  readonly outputPath?: string | undefined
  readonly signal: AbortSignal
}): Promise<{ readonly path: string; readonly bytes: number }> {
  const { fs, cwd, batch, signal } = params
  signal.throwIfAborted()
  const safeTitle = batch.jobTitle.replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/gu, '-').replace(/^-+|-+$/gu, '') || 'job'
  const customPath = params.outputPath?.trim() ?? ''
  const relativeTarget = customPath.length > 0 ? customPath : `recruitment-${safeTitle}-${batch.id}.xlsx`
  const normalizedTarget = relativeTarget.toLowerCase().endsWith('.xlsx') ? relativeTarget : `${relativeTarget}.xlsx`

  const resolveOpts = { ...(cwd === undefined ? {} : { cwd }), signal }
  const rootTarget = await fs.resolve('.', resolveOpts)
  const fileTarget = await fs.resolve(normalizedTarget, resolveOpts)
  if (!fs.contains(rootTarget, fileTarget)) {
    throw new RecruitmentError(
      'RECRUITMENT_INVALID_INPUT',
      `Export path "${normalizedTarget}" must stay inside the current workspace directory.`,
    )
  }

  const hostPath = fs.processPath(fileTarget)
  if (fs.processPathFromHostPath(hostPath) === undefined) {
    throw new RecruitmentError(
      'RECRUITMENT_EXPORT_FAILED',
      'Excel export requires a Host-accessible workspace filesystem.',
    )
  }

  const bytes = await buildRecruitmentWorkbookBytes(batch)
  signal.throwIfAborted()
  try {
    await writeFileAtomic(hostPath, bytes, { mode: 0o644, dirMode: 0o755 })
  } catch (error) {
    throw new RecruitmentError(
      'RECRUITMENT_EXPORT_FAILED',
      `Failed to write Excel report to "${fileTarget.displayPath}": ${errorMessageOf(error)}`,
      { cause: error },
    )
  }
  return { path: fileTarget.displayPath, bytes: bytes.byteLength }
}
