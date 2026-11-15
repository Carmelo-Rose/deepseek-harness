/**
 * Model-facing `recruitment_job`, `recruitment_match`, and `recruitment_report` tools
 * delegating business rules, persistence, and scoring to `ctx.recruitment`.
 * @module @deepseek-ai/dsh-tool-recruitment
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import type {} from '@deepseek-ai/dsh-recruitment'
import { CandidateEntryId, RecruitmentBatchId, RecruitmentJobId } from '@deepseek-ai/dsh-recruitment/error'
import type {
  CandidateTier,
  RecruitmentBatchCounts,
  RecruitmentBatchState,
  RecruitmentJobRecord,
  RecruitmentJobStatus,
  RecruitmentResumeSource,
} from '@deepseek-ai/dsh-recruitment/types'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { boundUtf8Text, buildLeaderboardMeta, formatBatchReportText, formatJobDetail } from './format.ts'

/** Cordis plugin name. */
export const name = 'tool-recruitment'

/** Required services: the tool registry and the recruitment domain service. */
export const inject = ['tools', 'recruitment']

/** Model-facing output byte budget configuration. */
export interface Config {
  /** Maximum UTF-8 bytes emitted by `recruitment_job`, `recruitment_match`, or `recruitment_report`. */
  maxReportBytes: number
}

/** Loader validator for {@link Config}. */
export const Config: Schema<Config> = z.object({
  maxReportBytes: z.natural().min(256).default(32_768),
})

const CRITERION_INPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', description: 'Stable criterion slug, such as distributed-systems.' },
    label: { type: 'string', required: true, description: 'Short competency title.' },
    weight: { type: 'number', required: true, description: 'Positive relative weight.' },
    anchors: {
      type: 'object',
      additionalProperties: false,
      required: true,
      properties: {
        level3: { type: 'string', required: true, description: '3-point anchor: led production delivery with measurable results.' },
        level2: { type: 'string', required: true, description: '2-point anchor: independently delivered core production modules.' },
        level1: { type: 'string', required: true, description: '1-point anchor: introductory, academic, or assistive exposure.' },
      },
    },
  },
} as const

const KNOCKOUT_INPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', description: 'Stable knockout rule id.' },
    label: { type: 'string', required: true, description: 'Objective hard requirement; triggers rejection only on explicit contradicting resume facts.' },
    verificationQuestion: { type: 'string', description: 'Phone-screen question asked when the resume omits this fact.' },
  },
} as const

const RISK_INPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', description: 'Stable risk signal id.' },
    label: { type: 'string', required: true, description: 'Risk pattern to verify during phone screening.' },
  },
} as const

const BATCH_COUNTS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    total: { type: 'integer', required: true },
    processed: { type: 'integer', required: true },
    strongMatch: { type: 'integer', required: true },
    potential: { type: 'integer', required: true },
    mismatch: { type: 'integer', required: true },
    unchecked: { type: 'integer', required: true },
    duplicatesSkipped: { type: 'integer', required: true },
  },
} as const

const CANDIDATE_SUMMARY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    candidateId: { type: 'string', required: true },
    candidateName: { type: 'string', required: true },
    profileSummary: { type: 'string', required: true },
    sourceFileName: { type: 'string', required: true },
    tier: { type: 'string', enum: ['strong_match', 'potential', 'mismatch', 'unchecked'] as const, required: true },
    totalScore: { oneOf: [{ type: 'number' }, { type: 'null' }], required: true },
    knockoutTriggered: { type: 'boolean', required: true },
    strengths: { type: 'array', items: { type: 'string' }, required: true },
    concerns: { type: 'array', items: { type: 'string' }, required: true },
    followUpQuestions: { type: 'array', items: { type: 'string' }, required: true },
    summary: { type: 'string', required: true },
    uncheckedDetail: { type: 'string' },
    topQuotes: {
      type: 'array',
      required: true,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          label: { type: 'string', required: true },
          status: { type: 'string', required: true },
          points: { type: 'string', required: true },
          quote: { type: 'string', required: true },
          location: { type: 'string', required: true },
        },
      },
    },
  },
} as const

interface JobSummaryView {
  readonly jobId: string
  readonly title: string
  readonly department: string
  readonly rubricVersion: number
  readonly status: RecruitmentJobStatus
  readonly mustHaveCount: number
  readonly knockoutCount: number
}

function toJobSummary(job: RecruitmentJobRecord): JobSummaryView {
  return {
    jobId: job.id,
    title: job.title,
    department: job.department,
    rubricVersion: job.rubricVersion,
    status: job.status,
    mustHaveCount: job.rubric.mustHaves.length,
    knockoutCount: job.rubric.knockouts.length,
  }
}

interface JobToolOutput {
  readonly action: 'upsert' | 'list' | 'get' | 'archive'
  readonly text: string
  readonly job?: JobSummaryView
  readonly jobs?: JobSummaryView[]
}

interface MatchToolOutput {
  readonly mode: 'completed' | 'background'
  readonly batchId: string
  readonly backgroundJobId?: string
  readonly jobId: string
  readonly jobTitle: string
  readonly department: string
  readonly rubricVersion: number
  readonly state: RecruitmentBatchState
  readonly counts: RecruitmentBatchCounts
  readonly candidates: ReturnType<typeof import('@deepseek-ai/dsh-recruitment/scoring').projectCardCandidateRow>[]
  readonly text: string
}

interface ReportToolOutput {
  readonly mode: 'list' | 'detail'
  readonly text: string
  readonly truncated: boolean
  readonly exportedPath?: string
  readonly batchId?: string
  readonly jobId?: string
  readonly jobTitle?: string
  readonly department?: string
  readonly rubricVersion?: number
  readonly state?: RecruitmentBatchState
  readonly counts?: RecruitmentBatchCounts
  readonly candidates?: ReturnType<typeof import('@deepseek-ai/dsh-recruitment/scoring').projectCardCandidateRow>[]
  readonly batches?: {
    readonly batchId: string
    readonly jobId: string
    readonly jobTitle: string
    readonly rubricVersion: number
    readonly state: RecruitmentBatchState
    readonly total: number
    readonly strongMatch: number
    readonly potential: number
    readonly unchecked: number
  }[]
}

function omitUndefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const result: Record<string, unknown> = {}
  for (const [key, val] of Object.entries(obj)) {
    if (val !== undefined) result[key] = val
  }
  return result as Partial<T>
}

/**
 * Register `recruitment_job`, `recruitment_match`, and `recruitment_report` on `ctx.tools`.
 * @param ctx - Cordis context carrying `tools` and `recruitment`.
 * @param config - validated output byte ceiling.
 */
export function apply(ctx: Context, config: Config): void {
  const maxBytes = config.maxReportBytes

  ctx.tools.register(defineTool({
    name: 'recruitment_job',
    description: '管理在招岗位与结构化评分标尺（Rubric）。支持创建或更新岗位标尺（upsert）、列出岗位（list）、查看单个岗位标尺详情（get）或归档岗位（archive）。当人事提供新 JD 或口头调整某项权重/硬门槛时调用 upsert，固化标尺后再调用 recruitment_match。',
    parameters: {
      action: {
        type: 'string',
        enum: ['upsert', 'list', 'get', 'archive'] as const,
        required: true,
        description: 'Operation to run: upsert creates or updates a job rubric; list lists jobs; get reads one job; archive marks a job archived.',
      },
      jobId: {
        type: 'string',
        description: 'Target jobId; required for get and archive, optional for upsert (updates existing job and increments rubricVersion when supplied).',
      },
      title: {
        type: 'string',
        description: 'Position title for upsert (required when creating a new job).',
      },
      department: {
        type: 'string',
        description: 'Department or team name for upsert.',
      },
      jdText: {
        type: 'string',
        description: 'Raw job description prose or HR rubric adjustment note for upsert.',
      },
      includeArchived: {
        type: 'boolean',
        description: 'Include archived jobs when action is list; false by default.',
      },
      knockouts: {
        type: 'array',
        items: KNOCKOUT_INPUT_SCHEMA,
        description: 'Hard disqualification rules for upsert; only explicit contradicting facts reject a candidate.',
      },
      mustHaves: {
        type: 'array',
        items: CRITERION_INPUT_SCHEMA,
        description: 'Core weighted competency criteria (normalized into 85 points) with 1–3 point behavioral anchors.',
      },
      bonusItems: {
        type: 'array',
        items: CRITERION_INPUT_SCHEMA,
        description: 'Optional bonus criteria (normalized into up to 15 points).',
      },
      riskSignals: {
        type: 'array',
        items: RISK_INPUT_SCHEMA,
        description: 'Optional background risk signals converted into phone-screen verification questions.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: { type: 'string', enum: ['upsert', 'list', 'get', 'archive'] as const, required: true },
          text: { type: 'string', required: true },
          job: {
            type: 'object',
            additionalProperties: false,
            properties: {
              jobId: { type: 'string', required: true },
              title: { type: 'string', required: true },
              department: { type: 'string', required: true },
              rubricVersion: { type: 'integer', required: true },
              status: { type: 'string', enum: ['active', 'archived'] as const, required: true },
              mustHaveCount: { type: 'integer', required: true },
              knockoutCount: { type: 'integer', required: true },
            },
          },
          jobs: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                jobId: { type: 'string', required: true },
                title: { type: 'string', required: true },
                department: { type: 'string', required: true },
                rubricVersion: { type: 'integer', required: true },
                status: { type: 'string', enum: ['active', 'archived'] as const, required: true },
                mustHaveCount: { type: 'integer', required: true },
                knockoutCount: { type: 'integer', required: true },
              },
            },
          },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
      presentationMeta: (_args, value): JsonValue => ({
        recruitment: {
          kind: 'job_list',
          jobs: (value.jobs ?? [value.job!]).map(j => ({ ...j })),
        },
      }),
    },
    presentCall: args => ({ card: 'generic', title: `岗位标尺管理 (${args.action})`, kind: 'other' }),
    presentResult: (_args, result) => ({ card: 'generic', title: '岗位标尺管理', content: result.content }),
    async execute(args, exec): Promise<JobToolOutput> {
      exec.signal.throwIfAborted()
      switch (args.action) {
        case 'list': {
          const jobs = await ctx.recruitment.listJobs(args.includeArchived === true)
          const summaries = jobs.map(toJobSummary)
          const rawText = summaries.length === 0
            ? '当前尚无在招岗位，请先调用 recruitment_job(action="upsert") 录入岗位 JD。'
            : [
              `共找到 ${String(summaries.length)} 个岗位：`,
              ...summaries.map((j, idx) => {
                const dept = j.department.length > 0 ? `（${j.department}）` : ''
                return `${String(idx + 1)}. ${j.title}${dept} — jobId=${j.jobId}, v${String(j.rubricVersion)}, 核心项 ${String(j.mustHaveCount)} 项, 硬门槛 ${String(j.knockoutCount)} 项 [${j.status}]`
              }),
            ].join('\n')
          return {
            action: 'list',
            text: boundUtf8Text(rawText, maxBytes).text,
            jobs: summaries,
          }
        }
        case 'get': {
          if (args.jobId === undefined || args.jobId.trim().length === 0) {
            throw new ToolArgsError(['jobId is required when action is "get"'])
          }
          const job = await ctx.recruitment.getJob(RecruitmentJobId(args.jobId))
          return {
            action: 'get',
            text: boundUtf8Text(formatJobDetail(job), maxBytes).text,
            job: toJobSummary(job),
          }
        }
        case 'archive': {
          if (args.jobId === undefined || args.jobId.trim().length === 0) {
            throw new ToolArgsError(['jobId is required when action is "archive"'])
          }
          const archived = await ctx.recruitment.archiveJob(RecruitmentJobId(args.jobId))
          return {
            action: 'archive',
            text: boundUtf8Text(`已归档岗位：${archived.title} [jobId=${archived.id}]`, maxBytes).text,
            job: toJobSummary(archived),
          }
        }
        case 'upsert': {
          const mapCrit = (items: NonNullable<typeof args.mustHaves>, prefix: string) =>
            items.map((m, idx) => ({
              id: m.id ?? `${prefix}-${String(idx + 1)}`,
              label: m.label,
              weight: m.weight,
              anchors: m.anchors,
            }))
          const saved = await ctx.recruitment.upsertJob(
            {
              jobId: args.jobId === undefined ? undefined : RecruitmentJobId(args.jobId),
              title: args.title,
              department: args.department,
              jdText: args.jdText,
              knockouts: args.knockouts?.map((k, idx) => ({
                id: k.id ?? `ko-${String(idx + 1)}`,
                label: k.label,
                verificationQuestion: k.verificationQuestion,
              })),
              mustHaves: args.mustHaves === undefined ? undefined : mapCrit(args.mustHaves, 'must'),
              bonusItems: args.bonusItems === undefined ? undefined : mapCrit(args.bonusItems, 'bonus'),
              riskSignals: args.riskSignals?.map((r, idx) => ({
                id: r.id ?? `risk-${String(idx + 1)}`,
                label: r.label,
              })),
            },
            { agent: exec.agent, signal: exec.signal },
          )
          return {
            action: 'upsert',
            text: boundUtf8Text(`已保存岗位标尺：\n${formatJobDetail(saved)}`, maxBytes).text,
            job: toJobSummary(saved),
          }
        }
      }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'recruitment_match',
    description: '对指定岗位（jobId）执行单份或批量候选人简历匹配。简历来源三选一：本会话上传的完整 attachmentIds、工作区相对目录 directoryPath、或已有批次 sourceBatchId（标尺更新后免重传重评）。每份简历独立上下文评估，强制原文逐字引用校验与确定性加权算分；损坏或无法解析的文件标为 unchecked（待人工核验），绝不静默淘汰。返回后台任务时请勿轮询 job_output，等待完成通知后再读取或导出。',
    parameters: {
      jobId: {
        type: 'string',
        required: true,
        description: 'Target jobId from recruitment_job.',
      },
      attachmentIds: {
        type: 'array',
        items: { type: 'string' },
        description: 'Complete attachment ids uploaded in this Session (PDF, DOCX, DOC, TXT, MD, PNG/JPG, or ZIP). Mutually exclusive with directoryPath and sourceBatchId.',
      },
      directoryPath: {
        type: 'string',
        description: 'Workspace directory containing resume files or ZIP archives, relative to the Session working directory. Mutually exclusive with attachmentIds and sourceBatchId.',
      },
      sourceBatchId: {
        type: 'string',
        description: 'Existing batchId whose retained parsed resumes are re-scored against the latest job rubricVersion without re-uploading.',
      },
      runInBackground: {
        type: 'boolean',
        description: 'Force background execution through ctx.jobs even for small batches.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          mode: { type: 'string', enum: ['completed', 'background'] as const, required: true },
          batchId: { type: 'string', required: true },
          backgroundJobId: { type: 'string' },
          jobId: { type: 'string', required: true },
          jobTitle: { type: 'string', required: true },
          department: { type: 'string', required: true },
          rubricVersion: { type: 'integer', required: true },
          state: { type: 'string', enum: ['running', 'completed', 'failed', 'cancelled', 'interrupted'] as const, required: true },
          counts: { ...BATCH_COUNTS_SCHEMA, required: true },
          candidates: { type: 'array', items: CANDIDATE_SUMMARY_SCHEMA, required: true },
          text: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
      presentationMeta: (_args, value): JsonValue => ({
        recruitment: omitUndefined({
          kind: value.mode === 'background' ? 'background' : 'leaderboard',
          batchId: value.batchId,
          backgroundJobId: value.backgroundJobId,
          jobId: value.jobId,
          jobTitle: value.jobTitle,
          department: value.department,
          rubricVersion: value.rubricVersion,
          state: value.state,
          counts: value.counts,
          candidates: value.candidates,
        }) as JsonValue,
      }),
    },
    presentCall: args => ({ card: 'generic', title: `简历匹配初筛 (${args.jobId})`, kind: 'other' }),
    presentResult: (_args, result) => ({ card: 'generic', title: '简历匹配初筛', content: result.content }),
    async execute(args, exec): Promise<MatchToolOutput> {
      exec.signal.throwIfAborted()
      const attachmentList = args.attachmentIds ?? []
      const dirValue = args.directoryPath?.trim() ?? ''
      const batchValue = args.sourceBatchId?.trim() ?? ''
      const hasAttachments = attachmentList.length > 0
      const hasDir = dirValue.length > 0
      const hasBatch = batchValue.length > 0
      if (Number(hasAttachments) + Number(hasDir) + Number(hasBatch) !== 1) {
        throw new ToolArgsError([
          'Supply exactly one resume source: non-empty attachmentIds, directoryPath, or sourceBatchId',
        ])
      }

      let source: RecruitmentResumeSource
      if (hasAttachments) {
        source = {
          kind: 'attachments',
          attachmentIds: attachmentList.map(id => AttachmentId(id.trim())),
        }
      } else if (hasDir) {
        source = { kind: 'directory', directoryPath: dirValue }
      } else {
        source = { kind: 'batch', sourceBatchId: RecruitmentBatchId(batchValue) }
      }

      const outcome = await ctx.recruitment.matchBatch(
        {
          jobId: RecruitmentJobId(args.jobId),
          source,
          runInBackground: args.runInBackground,
        },
        { agent: exec.agent, signal: exec.signal },
      )

      if (outcome.mode === 'background') {
        const bgCounts: RecruitmentBatchCounts = {
          total: outcome.candidateCount,
          processed: 0,
          strongMatch: 0,
          potential: 0,
          mismatch: 0,
          unchecked: 0,
          duplicatesSkipped: 0,
        }
        const msg = boundUtf8Text(
          `已启动后台批量简历初筛：岗位「${outcome.jobTitle}」（标尺 v${String(outcome.rubricVersion)}），共 ${String(outcome.candidateCount)} 份简历。batchId=${outcome.batchId}; jobId=${outcome.jobId}。请先简要告知用户后台评估已启动，不要轮询 job_output；待收到任务完成通知后，调用 recruitment_report({ batchId: "${outcome.batchId}" }) 查看排行榜或导出 Excel。`,
          maxBytes,
        ).text
        return {
          mode: 'background',
          batchId: outcome.batchId,
          backgroundJobId: outcome.jobId,
          jobId: args.jobId.trim(),
          jobTitle: outcome.jobTitle,
          department: '',
          rubricVersion: outcome.rubricVersion,
          state: 'running',
          counts: bgCounts,
          candidates: [],
          text: msg,
        }
      }

      const formatted = formatBatchReportText({
        batch: outcome.batch,
        candidates: outcome.batch.candidates,
        maxBytes,
        detailed: outcome.batch.candidates.length <= 3,
      })
      const meta = buildLeaderboardMeta(outcome.batch, outcome.batch.candidates)
      return {
        mode: 'completed',
        batchId: outcome.batch.id,
        jobId: outcome.batch.jobId,
        jobTitle: outcome.batch.jobTitle,
        department: outcome.batch.department,
        rubricVersion: outcome.batch.rubricVersion,
        state: outcome.batch.state,
        counts: outcome.batch.counts,
        candidates: [...meta.recruitment.candidates!],
        text: formatted.text,
      }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'recruitment_report',
    description: '查询已保存的简历匹配批次排行榜、按分档/最低分/单人 candidateId 查看逐条原文引用与建议电话追问问题，或将完整批次导出为标准双工作表 .xlsx 初筛汇总表（导出后可配合 present 工具交付给人事下载）。不传 batchId 时列出最近批次。',
    parameters: {
      batchId: {
        type: 'string',
        description: 'Target batchId; omit to list recent screening batches in this Session.',
      },
      tier: {
        type: 'string',
        enum: ['strong_match', 'potential', 'mismatch', 'unchecked'] as const,
        description: 'Filter candidates by recommendation tier (requires batchId).',
      },
      minScore: {
        type: 'number',
        description: 'Filter candidates with deterministic totalScore >= minScore (0–100, requires batchId).',
      },
      candidateId: {
        type: 'string',
        description: 'Inspect full criterion-by-criterion quotes and follow-up questions for one candidateId (requires batchId).',
      },
      exportXlsx: {
        type: 'boolean',
        description: 'Generate an .xlsx screening workbook in the workspace for this batchId.',
      },
      outputPath: {
        type: 'string',
        description: 'Optional relative .xlsx filename inside the Session workspace when exportXlsx is true.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          mode: { type: 'string', enum: ['list', 'detail'] as const, required: true },
          text: { type: 'string', required: true },
          truncated: { type: 'boolean', required: true },
          exportedPath: { type: 'string' },
          batchId: { type: 'string' },
          jobId: { type: 'string' },
          jobTitle: { type: 'string' },
          department: { type: 'string' },
          rubricVersion: { type: 'integer' },
          state: { type: 'string', enum: ['running', 'completed', 'failed', 'cancelled', 'interrupted'] as const },
          counts: BATCH_COUNTS_SCHEMA,
          candidates: { type: 'array', items: CANDIDATE_SUMMARY_SCHEMA },
          batches: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                batchId: { type: 'string', required: true },
                jobId: { type: 'string', required: true },
                jobTitle: { type: 'string', required: true },
                rubricVersion: { type: 'integer', required: true },
                state: { type: 'string', enum: ['running', 'completed', 'failed', 'cancelled', 'interrupted'] as const, required: true },
                total: { type: 'integer', required: true },
                strongMatch: { type: 'integer', required: true },
                potential: { type: 'integer', required: true },
                unchecked: { type: 'integer', required: true },
              },
            },
          },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
      presentationMeta: (_args, value): JsonValue => value.mode === 'detail'
        ? {
          recruitment: omitUndefined({
            kind: 'leaderboard',
            batchId: value.batchId,
            jobId: value.jobId,
            jobTitle: value.jobTitle,
            department: value.department,
            rubricVersion: value.rubricVersion,
            state: value.state,
            counts: value.counts,
            exportedPath: value.exportedPath,
            candidates: value.candidates,
          }) as JsonValue,
        }
        : {},
    },
    presentCall: args => ({
      card: 'generic',
      title: args.exportXlsx === true ? '导出招聘初筛 Excel' : '读取招聘初筛报告',
      kind: 'read',
    }),
    presentResult: (_args, result) => ({ card: 'generic', title: '招聘初筛报告', content: result.content }),
    async execute(args, exec): Promise<ReportToolOutput> {
      exec.signal.throwIfAborted()
      const sessionId = exec.agent?.session.id

      if (args.batchId === undefined || args.batchId.trim().length === 0) {
        if (args.tier !== undefined || args.minScore !== undefined || args.candidateId !== undefined || args.exportXlsx === true) {
          throw new ToolArgsError(['batchId is required when filtering candidates or exporting an Excel report'])
        }
        const batches = await ctx.recruitment.listBatches(sessionId)
        const summaries = batches.map(b => ({
          batchId: b.id,
          jobId: b.jobId,
          jobTitle: b.jobTitle,
          rubricVersion: b.rubricVersion,
          state: b.state,
          total: b.counts.total,
          strongMatch: b.counts.strongMatch,
          potential: b.counts.potential,
          unchecked: b.counts.unchecked,
        }))
        const rawText = summaries.length === 0
          ? '当前会话暂无简历筛选批次记录。'
          : [
            `最近简历筛选批次（共 ${String(summaries.length)} 个）：`,
            ...summaries.map((b, idx) =>
              `${String(idx + 1)}. [${b.batchId}] ${b.jobTitle}（v${String(b.rubricVersion)}, ${b.state}）— 共 ${String(b.total)} 人：推荐面试 ${String(b.strongMatch)}，待定复核 ${String(b.potential)}，待核验 ${String(b.unchecked)}`),
          ].join('\n')
        const bounded = boundUtf8Text(rawText, maxBytes)
        return {
          mode: 'list',
          text: bounded.text,
          truncated: bounded.truncated,
          batches: summaries,
        }
      }

      const brandedBatchId = RecruitmentBatchId(args.batchId)
      let exportedPath: string | undefined
      if (args.exportXlsx === true) {
        const exported = await ctx.recruitment.exportBatchXlsx({
          batchId: brandedBatchId,
          outputPath: args.outputPath,
          agent: exec.agent,
          signal: exec.signal,
        })
        exportedPath = exported.path
      }

      const queried = await ctx.recruitment.queryReport(
        {
          batchId: brandedBatchId,
          tier: args.tier as CandidateTier | undefined,
          minScore: args.minScore,
          candidateId: args.candidateId === undefined ? undefined : CandidateEntryId(args.candidateId),
        },
        sessionId,
      )
      const detailed = args.candidateId !== undefined || queried.candidates.length <= 3
      const formatted = formatBatchReportText({
        batch: queried.batch,
        candidates: queried.candidates,
        maxBytes,
        detailed,
        ...(exportedPath === undefined ? {} : { exportedPath }),
      })
      const meta = buildLeaderboardMeta(queried.batch, queried.candidates, exportedPath)
      return omitUndefined({
        mode: 'detail' as const,
        text: formatted.text,
        truncated: formatted.truncated,
        exportedPath,
        batchId: queried.batch.id,
        jobId: queried.batch.jobId,
        jobTitle: queried.batch.jobTitle,
        department: queried.batch.department,
        rubricVersion: queried.batch.rubricVersion,
        state: queried.batch.state,
        counts: queried.batch.counts,
        candidates: [...meta.recruitment.candidates!],
      }) as ReportToolOutput
    },
  }))
}
