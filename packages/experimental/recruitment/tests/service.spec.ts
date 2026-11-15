import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ExcelJS from 'exceljs'
import { strToU8, zipSync } from 'fflate'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import LocalAttachmentStore from '@deepseek-ai/dsh-attachment-local'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import LocalJobRegistry from '@deepseek-ai/dsh-jobs-local'
import LlmRuntime, { createUserMessage, LlmAdapter, type GenerateOptions, type LlmModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm'
import SessionStore, { pluginRecordOf, SessionId } from '@deepseek-ai/dsh-session'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import RecruitmentService, { RecruitmentError } from '../src/index.ts'
import { errorMessageOf, RecruitmentJobId } from '../src/error.ts'
import { extractJsonObject, resolveScoringRoute, routeSupportsVision } from '../src/evaluator.ts'
import { exportRecruitmentBatchXlsx } from '../src/excel.ts'
import { collectDirectoryInputs, collectSessionAttachmentInputs, defaultExtractPdfPages, parseResumeInputs } from '../src/intake.ts'

/** Minimal deterministic PDF generator with selectable text for exercising `pdfjs-dist` without external files. */
function makeSelectablePdf(lines: readonly string[]): Uint8Array {
  const stream = lines
    .map((line, idx) => `BT /F1 10 Tf 20 ${String(460 - idx * 24)} Td (${line}) Tj ET`)
    .join('\n')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 500] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${String(stream.length)} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let pdf = '%PDF-1.7\n'
  const offsets = [0]
  objects.forEach((obj, idx) => {
    offsets.push(pdf.length)
    pdf += `${String(idx + 1)} 0 obj\n${obj}\nendobj\n`
  })
  const xref = pdf.length
  pdf += `xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n`
  for (const offset of offsets.slice(1)) {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
  }
  pdf += `trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R >>\nstartxref\n${String(xref)}\n%%EOF\n`
  return new TextEncoder().encode(pdf)
}

const TINY_PNG = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  ),
)

class ScriptedRecruitmentAdapter extends LlmAdapter {
  readonly id = 'mock-provider'
  readonly displayName = 'Mock Provider'
  visionEnabled = true
  failCandidateMatch: string | undefined

  override listModels(): Promise<LlmModelInfo[]> {
    return Promise.resolve([
      {
        id: 'mock-model',
        provider: this.id,
        name: 'Mock Model',
        inputModalities: this.visionEnabled ? ['text', 'image'] : ['text'],
      },
    ])
  }

  override resolveModel(provider: string, model: string): Promise<LlmModelInfo> {
    return Promise.resolve({
      id: model,
      provider,
      name: 'Mock Model',
      inputModalities: this.visionEnabled ? ['text', 'image'] : ['text'],
    })
  }

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const firstMsg = options.messages[0]
    const promptText = firstMsg?.role === 'user'
      ? firstMsg.content.filter(c => c.type === 'text').map(c => c.text).join('\n')
      : ''

    let reply: string
    if (options.system?.includes('逐页完整提取该简历图像') === true) {
      reply = '姓名：王五 | 清华大学硕士 | 主导分布式存储引擎研发，吞吐提升 65%'
    } else if (options.system?.includes('结构化评分标尺 JSON') === true) {
      reply = `\`\`\`json
${JSON.stringify({
  knockouts: [{ id: 'ko-edu', label: '本科及以上学历', verificationQuestion: '请核实最高统招学历？' }],
  mustHaves: [
    {
      id: 'core-arch',
      label: '分布式系统研发',
      weight: 60,
      anchors: { level3: '主导核心系统', level2: '独立负责模块', level1: '参与维护' },
    },
  ],
  bonusItems: [
    {
      id: 'bonus-oss',
      label: '开源贡献',
      weight: 15,
      anchors: { level3: 'Maintainer', level2: '核心PR', level1: '普通PR' },
    },
  ],
  riskSignals: [{ id: 'gap', label: '半年以上职业空窗' }],
})}
\`\`\``
    } else {
      if (this.failCandidateMatch !== undefined && promptText.includes(this.failCandidateMatch)) {
        yield {
          type: 'finish',
          reason: { kind: 'error', failure: { code: 'SERVER', message: 'simulated model error' } },
        }
        return
      }
      const isStrong = promptText.includes('吞吐提升 65%') || promptText.includes('Selectable Backend Architect')
      reply = JSON.stringify({
        candidateName: isStrong ? '王五' : '赵六',
        profileSummary: isStrong ? '6年经验 · 架构师' : '1年经验 · 初级开发',
        summary: isStrong ? '核心分布式经验高度契合' : '核心高并发经验不足',
        knockouts: [
          {
            ruleId: 'ko-edu',
            status: promptText.includes('清华大学硕士') ? 'passed' : 'unknown',
            quote: promptText.includes('清华大学硕士') ? '清华大学硕士' : '',
            location: 'Page 1',
          },
        ],
        criteria: [
          {
            criterionId: 'core-arch',
            status: isStrong ? 'met' : 'unmet',
            level: isStrong ? 3 : 0,
            quote: promptText.includes('吞吐提升 65%')
              ? '主导分布式存储引擎研发，吞吐提升 65%'
              : promptText.includes('Selectable Backend Architect')
                ? 'Selectable Backend Architect Distributed Storage Engine Lead'
                : '',
            location: 'Page 1',
          },
          {
            criterionId: 'bonus-oss',
            status: 'unknown',
            level: 0,
            quote: '',
          },
        ],
        risks: [{ ruleId: 'gap', observed: false }],
        followUpQuestions: ['目前薪资结构与期望涨幅是多少？'],
      })
    }

    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: reply }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: reply } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

const tempRoots: string[] = []
const activeContexts: Context[] = []

afterEach(async () => {
  while (activeContexts.length > 0) {
    const ctx = activeContexts.pop()
    await ctx?.fiber.dispose()
  }
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop()
    if (dir !== undefined) await rm(dir, { recursive: true, force: true })
  }
})

async function createTestHarness(configOverrides?: Partial<ConstructorParameters<typeof RecruitmentService>[1]>) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-recruitment-test-'))
  tempRoots.push(root)
  const storageDir = join(root, 'storage')
  const attachmentDir = join(root, 'attachments')
  const workspaceDir = join(root, 'workspace')
  await writeFile(join(root, '.keep'), '')

  const ctx = new Context()
  activeContexts.push(ctx)

  await ctx.plugin(Storage)
  await ctx.plugin(StorageJson, { root: storageDir })
  await ctx.plugin(StorageDomain, { backend: 'json', routes: {} })
  await ctx.plugin(LocalFileSystem, { cwd: workspaceDir })
  await ctx.plugin(WorkingDirectory)
  await ctx.plugin(SessionStore)
  await ctx.plugin(LocalAttachmentStore, { dshHome: attachmentDir })
  await ctx.plugin(LocalJobRegistry)
  ctx.jobs.attachController('test-controller')
  await ctx.plugin(LlmRuntime)

  const adapter = new ScriptedRecruitmentAdapter()
  ctx.llm.registerAdapter(['mock-provider'], adapter)

  const convertedDocxPath = join(root, 'converted-docx.txt')
  await writeFile(convertedDocxPath, '姓名：王五\n学历：清华大学硕士\n经历：主导分布式存储引擎研发，吞吐提升 65%。', 'utf8')

  ctx.provide('officeKit', {
    convertTo: async (req: { readonly source: { read(signal: AbortSignal, maxBytes: number): Promise<unknown> } }, signal: AbortSignal) => {
      await req.source.read(signal, 10 * 1024 * 1024)
      return { path: convertedDocxPath, bytes: 120, missingFonts: [] }
    },
    renderImages: async (req: { readonly source: { read(signal: AbortSignal, maxBytes: number): Promise<unknown> } }, signal: AbortSignal) => {
      await req.source.read(signal, 10 * 1024 * 1024)
      return {
        images: [{ png: TINY_PNG, width: 1, height: 1, page: 1 }],
        pageCount: 1,
        dpi: 144,
        missingFonts: [],
      }
    },
  } as never)

  await ctx.plugin(RecruitmentService, {
    candidateConcurrency: 2,
    syncBatchThreshold: 2,
    maxCandidatesPerBatch: 50,
    maxResumeBytes: 64 * 1024,
    pdfMinCharsPerPageForTextLayer: 30,
    maxVisionPagesPerResume: 3,
    strongMatchThreshold: 70,
    potentialMatchThreshold: 45,
    maxReportBytes: 32_768,
    ...configOverrides,
  })

  return { ctx, root, workspaceDir, storageDir, adapter }
}

describe('evaluator helpers and configuration guards', () => {
  it('validates threshold ordering, JSON extraction, and route resolution edge cases', async () => {
    expect(errorMessageOf(new Error('boom'))).toBe('boom')
    expect(errorMessageOf('plain-failure')).toBe('plain-failure')
    expect(() => extractJsonObject('not json at all')).toThrowError(RecruitmentError)
    expect(() => extractJsonObject('[1, 2, 3]')).toThrow(/must be an object/)
    expect(extractJsonObject('prefix {"ok":true} suffix')).toEqual({ ok: true })

    const signal = new AbortController().signal
    await expect(resolveScoringRoute(undefined, { signal })).rejects.toThrow(/No LLM runtime/)
    expect(await routeSupportsVision(undefined, { provider: 'p', model: 'm' }, signal)).toBe(false)

    const ctx = new Context()
    activeContexts.push(ctx)
    await ctx.plugin(Storage)
    await ctx.plugin(StorageJson, { root: await mkdtemp(join(tmpdir(), 'dsh-rec-cfg-')).then((d) => { tempRoots.push(d); return d }) })
    await ctx.plugin(StorageDomain, { backend: 'json', routes: {} })
    expect(() => new RecruitmentService(ctx, {
      candidateConcurrency: 1,
      syncBatchThreshold: 1,
      maxCandidatesPerBatch: 10,
      maxResumeBytes: 2048,
      pdfMinCharsPerPageForTextLayer: 20,
      maxVisionPagesPerResume: 2,
      strongMatchThreshold: 60,
      potentialMatchThreshold: 60,
      maxReportBytes: 4096,
    })).toThrow(/potentialMatchThreshold/)
  })
})

describe('RecruitmentService end-to-end domain lifecycle', () => {
  it('compiles JD rubrics, logs ignorable Session audit records, persists across restarts, and archives jobs', async () => {
    const { ctx, storageDir } = await createTestHarness()
    const signal = new AbortController().signal
    const session = ctx.sessions.create(SessionId('hr-session-1'))
    const fakeAgent = { session, options: { provider: 'mock-provider', model: 'mock-model' } } as never

    const created = await ctx.recruitment.upsertJob(
      {
        title: '分布式存储研发工程师',
        department: '基础架构部',
        jdText: '负责高并发分布式存储引擎研发，要求本科及以上学历，有开源贡献优先。',
      },
      { agent: fakeAgent, signal },
    )
    expect(created.rubricVersion).toBe(1)
    expect(created.rubric.mustHaves[0]?.id).toBe('core-arch')

    const auditEvents = session.snapshotEvents().map(pluginRecordOf).filter(r => r !== undefined)
    expect(auditEvents[0]?.type).toBe('plugin:recruitment/scoring-audit')

    const updated = await ctx.recruitment.upsertJob(
      {
        jobId: created.id,
        bonusItems: [
          {
            id: 'rust-exp',
            label: 'Rust 异步运行时经验',
            weight: 15,
            anchors: { level3: '主导', level2: '独立', level1: '了解' },
          },
        ],
      },
      { agent: fakeAgent, signal },
    )
    expect(updated.rubricVersion).toBe(2)

    await expect(ctx.recruitment.getJob(RecruitmentJobId('missing-job'))).rejects.toThrow(/was not found/)
    await expect(ctx.recruitment.upsertJob({ jobId: RecruitmentJobId('missing-job') }, { signal })).rejects.toThrow(/does not exist/)
    await expect(ctx.recruitment.upsertJob({ title: 'Only Title' }, { signal })).rejects.toThrow(/Supply either structured/)

    // Reopen over the same storage directory to prove durability across restarts.
    await ctx.fiber.dispose()
    activeContexts.pop()

    const ctx2 = new Context()
    activeContexts.push(ctx2)
    await ctx2.plugin(Storage)
    await ctx2.plugin(StorageJson, { root: storageDir })
    await ctx2.plugin(StorageDomain, { backend: 'json', routes: {} })
    await ctx2.plugin(RecruitmentService, RecruitmentService.Config())

    const listed = await ctx2.recruitment.listJobs()
    expect(listed).toHaveLength(1)
    expect(listed[0]?.rubricVersion).toBe(2)

    await ctx2.recruitment.archiveJob(created.id)
    expect(await ctx2.recruitment.listJobs(false)).toHaveLength(0)
    expect(await ctx2.recruitment.listJobs(true)).toHaveLength(1)
  })

  it('parses TXT, DOCX, selectable PDF, scanned PDF vision fallback, ZIP, duplicates, and unchecked files, then exports valid XLSX', async () => {
    const { ctx, workspaceDir, adapter } = await createTestHarness({ syncBatchThreshold: 10 })
    const signal = new AbortController().signal
    const session = ctx.sessions.create(SessionId('hr-session-2'))
    const fakeAgent = { session, options: { cwd: workspaceDir, provider: 'mock-provider', model: 'mock-model' } } as never

    const job = await ctx.recruitment.upsertJob(
      {
        jobId: RecruitmentJobId('storage-eng'),
        title: '分布式存储工程师',
        department: '基础架构',
        jdText: '需要分布式存储经验',
      },
      { agent: fakeAgent, signal },
    )

    const resumesDir = join(workspaceDir, 'resumes')
    const fsTarget = await ctx.fs.resolve('resumes/note.txt', { cwd: workspaceDir, signal })
    await ctx.fs.writeText(fsTarget, '姓名：赵六\n经历：熟悉基础 CRUD 业务开发。', undefined, signal)

    // Write DOCX (handled by mocked officeKit -> convertedDocxPath), selectable PDF, scanned PDF, duplicate TXT, and corrupted PDF
    await writeFile(join(resumesDir, 'candidate-word.docx'), 'fake-docx-binary-content')
    const selectablePdf = makeSelectablePdf([
      'Candidate: Selectable Backend Architect Distributed Storage Engine Lead',
      'Experience: 6 years building high-throughput storage clusters and Raft consensus.',
    ])
    await writeFile(join(resumesDir, 'candidate-selectable.pdf'), selectablePdf)
    const scannedLowDensityPdf = makeSelectablePdf(['Scan'])
    await writeFile(join(resumesDir, 'candidate-scanned.pdf'), scannedLowDensityPdf)
    await writeFile(join(resumesDir, 'corrupted.pdf'), 'not-a-valid-pdf-header')
    const zipBytes = zipSync({
      '__MACOSX/._ignored.txt': strToU8('ignored'),
      'dup-note.txt': strToU8('姓名：赵六\n经历：熟悉基础 CRUD 业务开发。'),
      'unsupported.pptx': strToU8('slides'),
    })
    await writeFile(join(resumesDir, 'archive.zip'), zipBytes)

    // Verify defaultExtractPdfPages directly as well
    const extractedPdf = await defaultExtractPdfPages(selectablePdf, signal)
    expect(extractedPdf.pageCount).toBe(1)
    expect(extractedPdf.pages[0]).toContain('Selectable Backend Architect')

    const matchResult = await ctx.recruitment.matchBatch(
      { jobId: job.id, source: { kind: 'directory', directoryPath: 'resumes' } },
      { agent: fakeAgent, signal },
    )
    expect(matchResult.mode).toBe('completed')
    if (matchResult.mode !== 'completed') throw new Error('expected synchronous completion')

    const { batch } = matchResult
    expect(batch.counts.duplicatesSkipped).toBe(1)
    expect(batch.counts.strongMatch).toBeGreaterThanOrEqual(2)
    expect(batch.counts.unchecked).toBe(2) // corrupted.pdf + unsupported.pptx
    expect(batch.counts.mismatch).toBe(1) // note.txt (赵六)

    // Query filtering & Session isolation
    await expect(ctx.recruitment.getBatch(batch.id, SessionId('other-session'))).rejects.toThrow(/was not found/)
    const strongOnly = await ctx.recruitment.queryReport({ batchId: batch.id, tier: 'strong_match' }, session.id)
    expect(strongOnly.candidates.every(c => c.tier === 'strong_match')).toBe(true)
    const singleCand = await ctx.recruitment.queryReport(
      { batchId: batch.id, candidateId: batch.candidates[0]!.candidateId },
      session.id,
    )
    expect(singleCand.candidates).toHaveLength(1)

    // Re-score saved batch against updated rubric without re-uploading
    await ctx.recruitment.upsertJob(
      {
        jobId: job.id,
        mustHaves: [
          {
            id: 'core-arch',
            label: '分布式系统研发',
            weight: 100,
            anchors: { level3: '主导', level2: '独立', level1: '参与' },
          },
        ],
      },
      { agent: fakeAgent, signal },
    )
    const rescored = await ctx.recruitment.matchBatch(
      { jobId: job.id, source: { kind: 'batch', sourceBatchId: batch.id } },
      { agent: fakeAgent, signal },
    )
    expect(rescored.mode).toBe('completed')

    // Export XLSX and verify sheets with ExcelJS
    const exported = await ctx.recruitment.exportBatchXlsx({
      batchId: batch.id,
      outputPath: 'exports/screening-summary',
      agent: fakeAgent,
      signal,
    })
    expect(exported.path).toContain('screening-summary.xlsx')
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.readFile(exported.path)
    expect(workbook.worksheets.map(ws => ws.name)).toEqual(['候选人初筛排行榜', '评分标尺快照'])
    expect(workbook.getWorksheet('候选人初筛排行榜')?.rowCount).toBe(batch.candidates.length + 1)

    // Reject path traversal outside workspace
    await expect(ctx.recruitment.exportBatchXlsx({
      batchId: batch.id,
      outputPath: '../outside.xlsx',
      agent: fakeAgent,
      signal,
    })).rejects.toThrow(/must stay inside/)

    // Model failure on one candidate converts that candidate to `unchecked` rather than failing the batch
    adapter.failCandidateMatch = '赵六'
    const partialFail = await ctx.recruitment.matchBatch(
      { jobId: job.id, source: { kind: 'batch', sourceBatchId: batch.id } },
      { agent: fakeAgent, signal },
    )
    if (partialFail.mode === 'completed') {
      expect(partialFail.batch.candidates.some(c => c.uncheckedReason === 'model_evaluation_failed')).toBe(true)
    }
  })

  it('handles Session attachments, durable batch reload, and background ctx.jobs execution and cancellation', async () => {
    const { ctx, storageDir } = await createTestHarness({ syncBatchThreshold: 1 })
    const signal = new AbortController().signal
    const session = ctx.sessions.create(SessionId('hr-session-bg'))
    const file1 = await ctx.attachments.saveFile({
      data: strToU8('姓名：王五\n清华大学硕士\n主导分布式存储引擎研发，吞吐提升 65%'),
      name: 'wangwu.md',
    })
    const imgRef = await ctx.attachments.saveImage({
      data: TINY_PNG,
      mediaType: 'image/png',
      name: 'scan-resume.png',
    })
    session.append('user/message', createUserMessage({
      content: [
        { type: 'file', attachment: file1 },
        { type: 'image', attachment: imgRef },
      ],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    const fakeAgent = { session, options: { provider: 'mock-provider', model: 'mock-model' } } as never

    const job = await ctx.recruitment.upsertJob(
      { title: '存储专家', jdText: '分布式存储架构经验' },
      { agent: fakeAgent, signal },
    )

    const outcome = await ctx.recruitment.matchBatch(
      {
        jobId: job.id,
        source: { kind: 'attachments', attachmentIds: [file1.attachmentId, imgRef.attachmentId] },
        runInBackground: true,
      },
      { agent: fakeAgent, signal },
    )
    expect(outcome.mode).toBe('background')
    if (outcome.mode !== 'background') throw new Error('expected background outcome')

    // Wait for background job settlement
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const current = await ctx.recruitment.getBatch(outcome.batchId, session.id)
      if (current.state === 'completed') break
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    const completed = await ctx.recruitment.getBatch(outcome.batchId, session.id)
    expect(completed.state).toBe('completed')
    expect(completed.counts.total).toBe(2)
    expect(await ctx.recruitment.listBatches(session.id)).toHaveLength(1)

    // Cancel a background batch via ctx.jobs.kill
    const cancelledOutcome = await ctx.recruitment.matchBatch(
      {
        jobId: job.id,
        source: { kind: 'attachments', attachmentIds: [file1.attachmentId] },
        runInBackground: true,
      },
      { agent: fakeAgent, signal },
    )
    if (cancelledOutcome.mode === 'background') {
      await ctx.jobs.kill(cancelledOutcome.jobId as never, session.id, 'HR stopped batch')
    }

    // Reload from disk to exercise Zod schemas for both `jobs` and `batches` in domain.ts
    await ctx.fiber.dispose()
    activeContexts.pop()
    const reloadedCtx = new Context()
    activeContexts.push(reloadedCtx)
    await reloadedCtx.plugin(Storage)
    await reloadedCtx.plugin(StorageJson, { root: storageDir })
    await reloadedCtx.plugin(StorageDomain, { backend: 'json', routes: {} })
    await reloadedCtx.plugin(RecruitmentService, RecruitmentService.Config())
    const reloadedBatch = await reloadedCtx.recruitment.getBatch(outcome.batchId, session.id)
    expect(reloadedBatch.counts.total).toBe(2)
  })

  it('covers remaining intake edge cases (binary NUL, invalid UTF-8, empty files, oversize limits, missing converters)', async () => {
    const signal = new AbortController().signal
    const limits = {
      maxResumeBytes: 128,
      maxCandidatesPerBatch: 10,
      pdfMinCharsPerPageForTextLayer: 50,
      maxVisionPagesPerResume: 2,
    }
    const outcome = await parseResumeInputs(
      [
        { fileName: 'empty.txt', bytes: new Uint8Array(0) },
        { fileName: 'nul.txt', bytes: new Uint8Array([65, 0, 66]) },
        { fileName: 'bad-utf8.txt', bytes: new Uint8Array([0xff, 0xfe]) },
        { fileName: 'whitespace.md', bytes: strToU8('   \n  ') },
        { fileName: 'huge.txt', bytes: new Uint8Array(256).fill(65) },
        { fileName: 'pre-oversize.pdf', oversizeBytes: 512 },
        { fileName: 'no-office.docx', bytes: strToU8('docx-bytes') },
        { fileName: 'no-vision.png', bytes: TINY_PNG },
      ],
      limits,
      { ownerId: 'test-owner' },
      signal,
    )
    expect(outcome.resumes.map(r => r.uncheckedReason)).toEqual([
      'empty_resume_content',
      'binary_or_corrupted_text',
      'binary_or_corrupted_text',
      'empty_resume_content',
      'file_too_large',
      'file_too_large',
      'office_converter_unavailable',
      'scanned_pdf_requires_vision',
    ])
    await expect(parseResumeInputs([], limits, { ownerId: 'test' }, signal)).rejects.toThrow(/No resume files/)
    await expect(parseResumeInputs(
      Array.from({ length: 11 }, (_, idx) => ({ fileName: `f-${String(idx)}.txt`, bytes: strToU8(`content-${String(idx)}`) })),
      limits,
      { ownerId: 'test' },
      signal,
    )).rejects.toThrow(/exceeds maxCandidatesPerBatch/)

    // Non-host filesystem & write failure in exportRecruitmentBatchXlsx, plus directory/session intake errors
    const { ctx, workspaceDir } = await createTestHarness()
    await expect(collectDirectoryInputs(ctx.fs, 'missing-dir', workspaceDir, 1024, signal)).rejects.toThrow(/does not exist/)
    const regularFile = await ctx.fs.resolve('single.txt', { cwd: workspaceDir, signal })
    await ctx.fs.writeText(regularFile, 'hello', undefined, signal)
    await expect(collectDirectoryInputs(ctx.fs, 'single.txt', workspaceDir, 1024, signal)).rejects.toThrow(/not a directory/)

    const emptySession = ctx.sessions.create(SessionId('empty-s'))
    await expect(collectSessionAttachmentInputs(emptySession, ctx.attachments, [], 1024, signal)).rejects.toThrow(/at least one/)
    await expect(collectSessionAttachmentInputs(emptySession, ctx.attachments, ['missing' as never], 1024, signal)).rejects.toThrow(/not present/)

    const fakeRemoteFs = {
      resolve: (p: string) => ctx.fs.resolve(p, { cwd: workspaceDir, signal }),
      contains: () => true,
      processPath: () => '/remote/file.xlsx',
      processPathFromHostPath: () => undefined,
    } as never
    const dummyJob = await ctx.recruitment.upsertJob({
      title: 'Test',
      mustHaves: [{ id: 'm1', label: 'Skill', weight: 10, anchors: { level3: '3', level2: '2', level1: '1' } }],
    }, { signal })
    const dummyMatch = await ctx.recruitment.matchBatch(
      { jobId: dummyJob.id, source: { kind: 'directory', directoryPath: '.' } },
      { signal },
    )
    if (dummyMatch.mode === 'completed') {
      await expect(exportRecruitmentBatchXlsx({
        fs: fakeRemoteFs,
        batch: dummyMatch.batch,
        signal,
      })).rejects.toThrow(/Host-accessible/)
    }
  })
})
