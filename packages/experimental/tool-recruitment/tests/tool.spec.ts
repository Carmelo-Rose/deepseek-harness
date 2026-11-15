import { Buffer } from 'node:buffer'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import LocalJobRegistry from '@deepseek-ai/dsh-jobs-local'
import LlmRuntime, { LlmAdapter, type GenerateOptions, type LlmModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { PtcRuntime, type PtcRunRequest, type PtcRunResult, type PtcRunSpec } from '@deepseek-ai/dsh-ptc-runtime'
import RecruitmentService from '@deepseek-ai/dsh-recruitment'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-executor-native'
import * as PtcExecutor from '@deepseek-ai/dsh-tool-executor-ptc'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as ToolRecruitment from '../src/index.ts'
import { boundUtf8Text, buildLeaderboardMeta, formatBatchReportText } from '../src/format.ts'

class InlineTestPtcRuntime extends PtcRuntime {
  readonly language = 'typescript'
  readonly isolation = 'fixture'
  override get retainsState() { return false }
  override get programFormat() { return 'repl' as const }
  override get executionInstructions() { return 'Test PTC runtime.' }
  override get timeout() { return { defaultMs: 30_000, maxMs: 60_000 } }

  resolve(request: PtcRunRequest): PtcRunSpec {
    return { ...request, cwd: request.cwd ?? process.cwd(), timeoutMs: request.timeoutMs ?? 30_000 }
  }

  async run(spec: PtcRunSpec): Promise<PtcRunResult> {
    const toolsNs = spec.bindings?.find(ns => ns.global === 'tools')?.functions ?? {}
    const upsertFn = toolsNs.recruitment_job as (args: Record<string, unknown>) => Promise<{ job: { jobId: string } }>
    const matchFn = toolsNs.recruitment_match as (args: Record<string, unknown>) => Promise<{ mode: string; counts: { total: number } }>
    const saved = await upsertFn({
      action: 'upsert',
      title: 'PTC 算法岗',
      mustHaves: [{ label: '深度学习框架', weight: 100, anchors: { level3: 'L3', level2: 'L2', level1: 'L1' } }],
    })
    const matched = await matchFn({ jobId: saved.job.jobId, directoryPath: 'resumes' })
    return {
      output: [{ type: 'text', text: `${JSON.stringify({ mode: matched.mode, total: matched.counts.total })}\n` }],
    }
  }
}

class ToolSpecMockAdapter extends LlmAdapter {
  readonly id = 'mock'
  readonly displayName = 'Mock'

  override listModels(): Promise<LlmModelInfo[]> {
    return Promise.resolve([{ id: 'mock-m', provider: 'mock', name: 'Mock M', inputModalities: ['text'] }])
  }

  override resolveModel(provider: string, model: string): Promise<LlmModelInfo> {
    return Promise.resolve({ id: model, provider, name: 'Mock M', inputModalities: ['text'] })
  }

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const payload = options.system?.includes('结构化评分标尺 JSON') === true
      ? JSON.stringify({
        mustHaves: [
          {
            id: 'must-1',
            label: '架构咨询经验',
            weight: 100,
            anchors: { level3: '主导', level2: '独立', level1: '参与' },
          },
        ],
      })
      : JSON.stringify({
        candidateName: '陈七',
        profileSummary: '5年经验 · 复旦硕士',
        summary: '高并发搜索架构经验丰富',
        knockouts: [{ ruleId: 'ko-1', status: 'passed', quote: '复旦大学计算机硕士', location: 'Page 1' }],
        criteria: [
          {
            criterionId: 'must-1',
            status: 'met',
            level: 3,
            quote: '主导万亿级检索集群架构升级，检索延迟下降 35%',
            location: 'Page 1',
            note: '量化指标清晰',
          },
        ],
        risks: [],
        followUpQuestions: ['请确认可入职时间？'],
      })
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: payload }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: payload } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

let tempDir: string
let ctx: Context
let toolFiber: Awaited<ReturnType<Context['plugin']>>

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'dsh-tool-rec-'))
  const resumesDir = join(tempDir, 'resumes')
  ctx = new Context()
  await ctx.plugin(Storage)
  await ctx.plugin(StorageJson, { root: join(tempDir, 'storage') })
  await ctx.plugin(StorageDomain, { backend: 'json', routes: {} })
  await ctx.plugin(LocalFileSystem, { cwd: tempDir })
  await ctx.plugin(LocalJobRegistry)
  ctx.jobs.attachController('test-controller')
  await ctx.plugin(LlmRuntime)
  ctx.llm.registerAdapter(['mock'], new ToolSpecMockAdapter())
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolExecutor)
  await ctx.plugin(RecruitmentService, { ...RecruitmentService.Config(), syncBatchThreshold: 3 })
  toolFiber = await ctx.plugin(ToolRecruitment, { maxReportBytes: 8192 })

  const resumeTarget = await ctx.fs.resolve('resumes/chenqi.md', { cwd: tempDir })
  await ctx.fs.writeText(
    resumeTarget,
    '# 陈七\n复旦大学计算机硕士\n主导万亿级检索集群架构升级，检索延迟下降 35%。',
  )
  await writeFile(join(resumesDir, 'broken.pdf'), 'invalid-pdf')
})

afterEach(async () => {
  await toolFiber?.dispose()
  await ctx?.fiber.dispose()
  await rm(tempDir, { recursive: true, force: true })
})

async function callTool(name: string, args: Record<string, unknown>) {
  const batch = await ctx.tools.execute({
    calls: [{ type: 'tool-call', id: `call-${name}` as never, name, arguments: JSON.stringify(args) }],
    signal: new AbortController().signal,
  })
  return batch.results[0]!.result
}

describe('tool-recruitment schema, HMR, and UTF-8 byte limits', () => {
  it('registers all three tools and unregisters them cleanly on HMR fiber disposal', async () => {
    expect(ctx.tools.schemas().map(s => s.name).sort()).toEqual([
      'recruitment_job',
      'recruitment_match',
      'recruitment_report',
    ])
    await toolFiber.dispose()
    expect(ctx.tools.schemas().map(s => s.name)).toEqual([])
    toolFiber = await ctx.plugin(ToolRecruitment, { maxReportBytes: 8192 })
    expect(ctx.tools.schemas()).toHaveLength(3)
  })

  it('enforces exact UTF-8 byte bounds across tiny, exact, multibyte, and oversized single-entry inputs', () => {
    const chinese = '候选人评估报告：张三、李四、王五、赵六——分布式搜索推荐架构师初筛详情汇总。'.repeat(10)
    for (const limit of [12, 24, 64, 180, 512]) {
      const bounded = boundUtf8Text(chinese, limit, 5)
      expect(Buffer.byteLength(bounded.text, 'utf8')).toBeLessThanOrEqual(limit)
      expect(bounded.truncated).toBe(true)
      // Verify no broken UTF-8 replacement characters from mid-codepoint slicing
      expect(bounded.text.includes('\ufffd')).toBe(false)
    }
    const fits = boundUtf8Text('简短报告', 256)
    expect(fits).toEqual({ text: '简短报告', truncated: false })
    const noCountHint = boundUtf8Text(chinese, 120)
    expect(noCountHint.truncated).toBe(true)
    expect(Buffer.byteLength(noCountHint.text, 'utf8')).toBeLessThanOrEqual(120)
  })
})

describe('recruitment_job, recruitment_match, and recruitment_report execution', () => {
  it('executes full job lifecycle, sync & background matching, report filtering, XLSX export, and structured error codes', async () => {
    // Empty list before creating jobs
    const emptyList = await callTool('recruitment_job', { action: 'list' })
    expect(emptyList.isError).toBeFalsy()

    // Validation failures return ToolArgsError with INVALID_ARGS
    const missingJobIdGet = await callTool('recruitment_job', { action: 'get' })
    expect(missingJobIdGet.isError).toBe(true)
    expect(missingJobIdGet.error?.info?.name).toBe('ToolArgsError')
    expect(missingJobIdGet.error?.info?.code).toBe('INVALID_ARGS')

    const missingJobIdArchive = await callTool('recruitment_job', { action: 'archive' })
    expect(missingJobIdArchive.isError).toBe(true)
    expect(missingJobIdArchive.error?.info?.code).toBe('INVALID_ARGS')

    const badMatchArgs = await callTool('recruitment_match', { jobId: 'j1' })
    expect(badMatchArgs.isError).toBe(true)
    expect(badMatchArgs.error?.info?.code).toBe('INVALID_ARGS')

    const badReportArgs = await callTool('recruitment_report', { tier: 'strong_match' })
    expect(badReportArgs.isError).toBe(true)
    expect(badReportArgs.error?.info?.code).toBe('INVALID_ARGS')

    const emptyBatches = await callTool('recruitment_report', {})
    expect(emptyBatches.isError).toBeFalsy()

    const attachmentNoAgent = await callTool('recruitment_match', {
      jobId: 'missing',
      attachmentIds: ['att-1'],
    })
    expect(attachmentNoAgent.isError).toBe(true)

    // Upsert raw-JD job without department or explicit mustHaves
    const rawJdJob = await callTool('recruitment_job', {
      action: 'upsert',
      title: '独立顾问岗',
      jdText: '需要丰富架构咨询经验',
    })
    expect(rawJdJob.isError).toBeFalsy()

    // Upsert structured job rubric
    const upserted = await callTool('recruitment_job', {
      action: 'upsert',
      jobId: 'search-arch',
      title: '搜索架构师',
      department: '搜索工程部',
      jdText: '负责大规模检索引擎架构演进',
      knockouts: [{ label: '硕士及以上学历', verificationQuestion: '请核实最高学历？' }],
      mustHaves: [
        {
          label: '大规模检索系统架构',
          weight: 85,
          anchors: { level3: '主导万亿级集群', level2: '独立负责模块', level1: '基础了解' },
        },
      ],
      bonusItems: [
        {
          label: 'C++/Rust 高性能编程',
          weight: 15,
          anchors: { level3: '核心作者', level2: '熟练实战', level1: '入门' },
        },
      ],
      riskSignals: [{ label: '频繁跳槽' }],
    })
    expect(upserted.isError).toBeFalsy()

    // Get & List
    const gotJob = await callTool('recruitment_job', { action: 'get', jobId: 'search-arch' })
    expect(gotJob.isError).toBeFalsy()
    const listedJobs = await callTool('recruitment_job', { action: 'list' })
    expect(listedJobs.isError).toBeFalsy()
    expect(listedJobs.meta).toMatchObject({ recruitment: { kind: 'job_list' } })

    // Domain error preserves RecruitmentError code
    const missingJobErr = await callTool('recruitment_job', { action: 'get', jobId: 'non-existent' })
    expect(missingJobErr.isError).toBe(true)
    expect(missingJobErr.error?.info?.name).toBe('RecruitmentError')
    expect(missingJobErr.error?.info?.code).toBe('RECRUITMENT_JOB_NOT_FOUND')

    // Synchronous directory match
    const matched = await callTool('recruitment_match', {
      jobId: 'search-arch',
      directoryPath: 'resumes',
    })
    expect(matched.isError).toBeFalsy()
    expect(matched.meta).toMatchObject({
      recruitment: {
        kind: 'leaderboard',
        jobId: 'search-arch',
        counts: { total: 2, strongMatch: 1, unchecked: 1 },
      },
    })
    const batchId = (matched.meta as { recruitment: { batchId: string } }).recruitment.batchId

    // Report list & filtered detail + XLSX export
    const batchList = await callTool('recruitment_report', {})
    expect(batchList.isError).toBeFalsy()

    const exportedReport = await callTool('recruitment_report', {
      batchId,
      tier: 'strong_match',
      minScore: 70,
      exportXlsx: true,
      outputPath: 'search-arch-report.xlsx',
    })
    expect(exportedReport.isError).toBeFalsy()
    expect((exportedReport.meta as { recruitment: { exportedPath?: string } }).recruitment.exportedPath)
      .toContain('search-arch-report.xlsx')

    // Re-score via sourceBatchId in background mode
    const bgMatched = await callTool('recruitment_match', {
      jobId: 'search-arch',
      sourceBatchId: batchId,
      runInBackground: true,
    })
    expect(bgMatched.isError).toBeFalsy()
    expect(bgMatched.meta).toMatchObject({ recruitment: { kind: 'background' } })

    // Presenters purity smoke
    for (const toolName of ['recruitment_job', 'recruitment_match', 'recruitment_report']) {
      const def = ctx.tools.get(toolName)
      const validArgs = { action: 'list', jobId: 'search-arch', exportXlsx: true }
      expect(def?.presentCall?.(validArgs as never)?.card).toBe('generic')
      expect(def?.presentCall?.({ action: 'list', jobId: 'search-arch', exportXlsx: false } as never)?.card).toBe('generic')
      expect(def?.presentResult?.(validArgs as never, { content: [{ type: 'text', text: 'ok' }], isError: false })?.card).toBe('generic')
    }

    // Truncation formatting, empty filtered view, and 50-row card cap
    const batchRecord = await ctx.recruitment.getBatch(batchId as never)
    const emptyFilter = await callTool('recruitment_report', {
      batchId,
      tier: 'potential',
    })
    expect(emptyFilter.isError).toBeFalsy()
    const singleDetail = await callTool('recruitment_report', {
      batchId,
      candidateId: batchRecord.candidates[0]!.candidateId,
    })
    expect(singleDetail.isError).toBeFalsy()

    const manyCandidates = Array.from({ length: 52 }, (_, idx) => ({
      ...batchRecord.candidates[0]!,
      candidateId: `cand-${String(idx + 1).padStart(3, '0')}` as never,
    }))
    const cappedMeta = buildLeaderboardMeta(batchRecord, manyCandidates)
    expect(cappedMeta.recruitment.truncatedCount).toBe(2)

    const tight = formatBatchReportText({
      batch: { ...batchRecord, counts: { ...batchRecord.counts, duplicatesSkipped: 2 } },
      candidates: [
        { ...batchRecord.candidates[0]!, followUpQuestions: [] },
        ...manyCandidates.slice(0, 4),
      ],
      maxBytes: 360,
      detailed: false,
    })
    expect(Buffer.byteLength(tight.text, 'utf8')).toBeLessThanOrEqual(360)
    expect(tight.truncated).toBe(true)

    // Archive job
    const archived = await callTool('recruitment_job', { action: 'archive', jobId: 'search-arch' })
    expect(archived.isError).toBeFalsy()
  })

  it('supports typed programmatic calls in PTC mode via run_code', async () => {
    const ptcCtx = new Context()
    try {
      await ptcCtx.plugin(Storage)
      await ptcCtx.plugin(StorageJson, { root: join(tempDir, 'ptc-storage') })
      await ptcCtx.plugin(StorageDomain, { backend: 'json', routes: {} })
      await ptcCtx.plugin(LocalFileSystem, { cwd: tempDir })
      await ptcCtx.plugin(LlmRuntime)
      ptcCtx.llm.registerAdapter(['mock'], new ToolSpecMockAdapter())
      await ptcCtx.plugin(SystemPrompt)
      ptcCtx.provide('workingDirectory', { ensure: async () => tempDir })
      await ptcCtx.plugin(ToolRuntime)
      await ptcCtx.plugin(InlineTestPtcRuntime)
      await ptcCtx.plugin(PtcExecutor)
      await ptcCtx.plugin(RecruitmentService, RecruitmentService.Config())
      await ptcCtx.plugin(ToolRecruitment, { maxReportBytes: 8192 })

      const batch = await ptcCtx.tools.execute({
        calls: [{
          type: 'tool-call',
          id: 'ptc-1' as never,
          name: 'run_code',
          arguments: JSON.stringify({
            code: 'await tools.recruitment_job({ action: "list" })',
            description: 'Create job rubric and match resumes programmatically',
          }),
        }],
        signal: new AbortController().signal,
      })
      const firstOutcome = batch.results[0]!.result
      expect(firstOutcome.error).toBeUndefined()
      const outputText = firstOutcome.content.filter(c => c.type === 'text').map(c => c.text).join('\n')
      expect(outputText).toContain('"mode":"completed"')
      expect(outputText).toContain('"total":2')
    } finally {
      await ptcCtx.fiber.dispose()
    }
  })
})
