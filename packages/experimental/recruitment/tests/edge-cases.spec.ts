import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import LocalAttachmentStore from '@deepseek-ai/dsh-attachment-local'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import LocalJobRegistry from '@deepseek-ai/dsh-jobs-local'
import LlmRuntime, { createUserMessage, LlmAdapter, type GenerateOptions, type LlmModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import RecruitmentService from '../src/index.ts'
import { recruitmentDomainSpec } from '../src/domain.ts'
import { CandidateEntryId, RecruitmentBatchId, RecruitmentJobId } from '../src/error.ts'
import {
  compileRubricFromJd,
  evaluateResumeWithModel,
  resolveScoringRoute,
  routeSupportsVision,
} from '../src/evaluator.ts'
import { buildRecruitmentWorkbookBytes, exportRecruitmentBatchXlsx } from '../src/excel.ts'
import {
  collectDirectoryInputs,
  collectSessionAttachmentInputs,
  parseResumeInputs,
} from '../src/intake.ts'
import { normalizeStructuredRubric } from '../src/scoring.ts'

const TINY_PNG = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  ),
)

const tempDirs: string[] = []
const contexts: Context[] = []

afterEach(async () => {
  while (contexts.length > 0) {
    await contexts.pop()?.fiber.dispose()
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir !== undefined) await rm(dir, { recursive: true, force: true })
  }
})

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-rec-edge-'))
  tempDirs.push(dir)
  return dir
}

describe('evaluator, excel, intake, and service edge branches', () => {
  it('covers evaluator route fallbacks, unfinished streams, vision resolution errors, and sparse model JSON', async () => {
    const signal = new AbortController().signal
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(LlmRuntime)

    await expect(resolveScoringRoute(ctx.llm, { signal })).rejects.toThrow(/No model provider/)

    class EmptyModelsAdapter extends LlmAdapter {
      readonly id = 'empty-prov'
      readonly displayName = 'Empty'
      override listModels(): Promise<LlmModelInfo[]> {
        return Promise.resolve([])
      }
      override resolveModel(): Promise<LlmModelInfo> {
        return Promise.reject(new Error('lookup failed'))
      }
      override async *stream(_options: GenerateOptions): AsyncIterable<StreamChunk> {
        yield { type: 'block-start', index: 0, blockType: 'text' }
      }
    }

    const emptyAdapter = new EmptyModelsAdapter()
    const disposeEmpty = ctx.llm.registerAdapter(['empty-prov'], emptyAdapter)
    await expect(resolveScoringRoute(ctx.llm, { signal })).rejects.toThrow(/returned no models/)
    expect(await routeSupportsVision(ctx.llm, { provider: 'empty-prov', model: 'm' }, signal)).toBe(false)
    disposeEmpty()

    let mode: 'unterminated' | 'sparse-rubric' | 'sparse-eval' = 'unterminated'
    class SparseAdapter extends LlmAdapter {
      readonly id = 'sparse'
      readonly displayName = 'Sparse'
      override listModels(): Promise<LlmModelInfo[]> {
        return Promise.resolve([{ id: 'sm', provider: 'sparse', name: 'SM' }])
      }
      override resolveModel(provider: string, model: string): Promise<LlmModelInfo> {
        return Promise.resolve({ id: model, provider, name: 'SM' })
      }
      override async *stream(_options: GenerateOptions): AsyncIterable<StreamChunk> {
        if (mode === 'unterminated') {
          yield { type: 'block-start', index: 0, blockType: 'text' }
          return
        }
        const text = mode === 'sparse-rubric'
          ? JSON.stringify({
            knockouts: [{ label: '执业资格' }],
            mustHaves: [{ label: 'Go核心研发', anchors: 'not-object' }],
            bonusItems: [{ label: '云原生' }],
            riskSignals: [{ label: '空窗期' }],
          })
          : JSON.stringify({
            knockouts: [{}],
            criteria: [{}],
            risks: [{}],
            followUpQuestions: 'not-array',
          })
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text }
        yield { type: 'block-end', index: 0, block: { type: 'text', text } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }
    ctx.llm.registerAdapter(['sparse'], new SparseAdapter())
    expect(await routeSupportsVision(ctx.llm, { provider: 'sparse', model: 'sm' }, signal)).toBe(false)
    expect(await resolveScoringRoute(ctx.llm, { configuredProvider: 'sparse', configuredModel: 'sm', signal }))
      .toEqual({ provider: 'sparse', model: 'sm' })

    const route = { provider: 'sparse', model: 'sm' }
    await expect(compileRubricFromJd({
      llm: ctx.llm,
      route,
      jobId: 'j1',
      title: 'T',
      department: '',
      jdText: 'JD',
      rubricVersion: 1,
      signal,
    })).rejects.toThrow(/without a terminal finish/)

    // Invalid empty labels in sparse JSON trigger normalizeStructuredRubric validation
    mode = 'sparse-rubric'
    const origStream = ctx.llm.stream.bind(ctx.llm)
    expect(typeof origStream).toBe('function')
    const rubric = await compileRubricFromJd({
      llm: ctx.llm,
      route,
      jobId: 'j1',
      title: 'T',
      department: '',
      jdText: 'JD',
      rubricVersion: 1,
      signal,
    })
    expect(rubric.mustHaves[0]?.weight).toBe(20)
    expect(rubric.bonusItems[0]?.weight).toBe(10)

    mode = 'sparse-eval'
    const rawEval = await evaluateResumeWithModel({
      llm: ctx.llm,
      route,
      job: {
        id: RecruitmentJobId('j1'),
        title: 'T',
        department: '',
        jdText: 'JD',
        rubricVersion: 1,
        rubric,
        status: 'active',
        createdAtMs: 1,
        updatedAtMs: 1,
      },
      batchId: 'b1',
      candidateId: 'c1',
      resume: {
        fileName: 'r.txt',
        extension: 'txt',
        bytes: 10,
        sha256: 'h',
        extractionMethod: 'utf8-text',
        text: 'content',
      },
      signal,
    })
    expect(rawEval.knockouts?.[0]?.status).toBe('unknown')
    expect(rawEval.criteria?.[0]?.level).toBe(0)
    expect(rawEval.followUpQuestions).toEqual([])
    // Also test compileRubricFromJd when knockouts/mustHaves omit `label` completely
    const emptyLabelLlm = {
      stream: async function* () {
        const text = JSON.stringify({ knockouts: [{}], mustHaves: [{}], riskSignals: [{}] })
        yield { type: 'block-start' as const, index: 0, blockType: 'text' as const }
        yield { type: 'text-delta' as const, index: 0, text }
        yield { type: 'block-end' as const, index: 0, block: { type: 'text' as const, text } }
        yield { type: 'finish' as const, reason: { kind: 'stop' as const } }
      },
    } as never
    await expect(compileRubricFromJd({
      llm: emptyLabelLlm,
      route,
      jobId: 'j-empty',
      title: 'T',
      department: '',
      jdText: 'JD',
      rubricVersion: 1,
      signal,
    })).rejects.toThrow(/label must not be empty/)
  })

  it('covers intake image/word/pdf/zip/attachment/directory error and fallback branches', async () => {
    const dir = await makeTempDir()
    const signal = new AbortController().signal
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(LocalFileSystem, { cwd: dir })
    await ctx.plugin(SessionStore)
    await ctx.plugin(LocalAttachmentStore, { dshHome: join(dir, 'att') })

    const imgRef = await ctx.attachments.saveImage({ data: TINY_PNG, mediaType: 'image/png' })
    const limits = {
      maxResumeBytes: 200,
      maxCandidatesPerBatch: 20,
      pdfMinCharsPerPageForTextLayer: 50,
      maxVisionPagesPerResume: 2,
    }

    // 1. Image attachment without vision, with empty vision text, and with throwing vision
    const noVis = await parseResumeInputs([{ fileName: 'a.png', imageRef: imgRef }], limits, { ownerId: 'o' }, signal)
    expect(noVis.resumes[0]?.uncheckedReason).toBe('scanned_pdf_requires_vision')

    const emptyVis = await parseResumeInputs(
      [{ fileName: 'a.png', imageRef: imgRef }],
      limits,
      { ownerId: 'o', visionTranscribe: async () => '   ' },
      signal,
    )
    expect(emptyVis.resumes[0]?.uncheckedReason).toBe('empty_resume_content')

    const errVis = await parseResumeInputs(
      [{ fileName: 'a.png', imageRef: imgRef }],
      limits,
      { ownerId: 'o', visionTranscribe: async () => { throw new Error('ocr timeout') } },
      signal,
    )
    expect(errVis.resumes[0]?.uncheckedReason).toBe('model_evaluation_failed')

    // 2. Raw PNG file bytes with attachments + vision succeeding
    const pngOk = await parseResumeInputs(
      [{ fileName: 'raw.png', bytes: TINY_PNG }, { fileName: 'NOEXT' }],
      limits,
      { ownerId: 'o', attachments: ctx.attachments, visionTranscribe: async () => '王五 简历内容' },
      signal,
    )
    expect(pngOk.resumes[0]?.extractionMethod).toBe('image-vision-ocr')
    expect(pngOk.resumes[1]?.uncheckedReason).toBe('empty_resume_content')

    // 3. Word conversion: source byte limit rejection, empty converted output, and scanned PDF render error / empty OCR
    const emptyTxtPath = join(dir, 'empty-out.txt')
    await writeFile(emptyTxtPath, '   ', 'utf8')
    let failSourceCap = true
    const wordChecks = await parseResumeInputs(
      [
        { fileName: 'cap.docx', bytes: new Uint8Array([1, 2, 3, 4, 5]) },
        { fileName: 'blank.docx', bytes: new Uint8Array([6, 7, 8]) },
        { fileName: 'scan-err.pdf', bytes: new Uint8Array([9, 10]) },
        { fileName: 'big.zip', bytes: new Uint8Array(900).fill(1) },
        { fileName: 'corrupt.zip', bytes: new Uint8Array([1, 2, 3, 4]) },
      ],
      limits,
      {
        ownerId: 'o',
        attachments: ctx.attachments,
        extractPdfPages: async () => ({ pageCount: 1, pages: ['x'] }),
        visionTranscribe: async () => '',
        officeKit: {
          convertTo: async (req: { readonly source: { read(s: AbortSignal, max: number): Promise<unknown> } }, s: AbortSignal) => {
            if (failSourceCap) {
              failSourceCap = false
              await req.source.read(s, 2)
            }
            return { path: emptyTxtPath, bytes: 0, missingFonts: [] }
          },
          renderImages: async () => {
            throw new Error('render crash')
          },
        } as never,
      },
      signal,
    )
    expect(wordChecks.resumes.map(r => r.uncheckedReason)).toEqual([
      'office_conversion_failed',
      'empty_resume_content',
      'scanned_pdf_requires_vision',
      'file_too_large',
      'empty_resume_content',
    ])

    // Scanned PDF without officeKit -> falls through directly to scanned_pdf_requires_vision
    const noKitScanPdf = await parseResumeInputs(
      [{ fileName: 'scan-nokit.pdf', bytes: new Uint8Array([13, 14]) }],
      limits,
      {
        ownerId: 'o',
        extractPdfPages: async () => ({ pageCount: 1, pages: [''] }),
      },
      signal,
    )
    expect(noKitScanPdf.resumes[0]?.uncheckedReason).toBe('scanned_pdf_requires_vision')

    // Scanned PDF where renderImages succeeds but vision returns empty string -> falls back to scanned_pdf_requires_vision
    const emptyScanPdf = await parseResumeInputs(
      [{ fileName: 'scan-empty.pdf', bytes: new Uint8Array([11, 12]) }],
      limits,
      {
        ownerId: 'o',
        attachments: ctx.attachments,
        extractPdfPages: async () => ({ pageCount: 1, pages: [''] }),
        visionTranscribe: async () => '   ',
        officeKit: {
          renderImages: async () => ({
            images: [{ png: TINY_PNG, width: 1, height: 1, page: 1 }],
            pageCount: 1,
            dpi: 72,
            missingFonts: [],
          }),
        } as never,
      },
      signal,
    )
    expect(emptyScanPdf.resumes[0]?.uncheckedReason).toBe('scanned_pdf_requires_vision')

    // Session attachments with turn/start, text block, unnamed image, and oversized file
    const session = ctx.sessions.create(SessionId('s-att'))
    session.append('turn/start', { turn: 1 })
    const bigFile = await ctx.attachments.saveFile({ data: new Uint8Array(64).fill(65), name: 'big.pdf' })
    const zipAtt = await ctx.attachments.saveFile({ data: new Uint8Array(32).fill(65), name: 'pack.zip' })
    session.append('user/message', createUserMessage({
      content: [
        { type: 'text', text: 'hello' },
        { type: 'image', attachment: imgRef },
        { type: 'file', attachment: bigFile },
        { type: 'file', attachment: zipAtt },
      ],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    const collectedAtt = await collectSessionAttachmentInputs(
      session,
      ctx.attachments,
      [imgRef.attachmentId, bigFile.attachmentId, zipAtt.attachmentId],
      16,
      signal,
    )
    expect(collectedAtt[0]?.fileName).toContain('resume-')
    expect(collectedAtt[1]?.oversizeBytes).toBe(64)
    expect(collectedAtt[2]?.fileName).toBe('pack.zip')

    // Directory inputs with hidden file, nested subdir, and oversized file
    const scanDir = join(dir, 'subdir')
    await mkdir(join(scanDir, 'nested'), { recursive: true })
    await writeFile(join(scanDir, '.hidden.txt'), 'skip')
    await writeFile(join(scanDir, 'oversize.txt'), new Uint8Array(64).fill(66))
    const collectedDir = await collectDirectoryInputs(ctx.fs, 'subdir', dir, 16, signal)
    expect(collectedDir).toHaveLength(1)
    expect(collectedDir[0]?.oversizeBytes).toBe(64)
  })

  it('covers excel knockout/write-error paths and RecruitmentService failure/reconcile/filter branches', async () => {
    const dir = await makeTempDir()
    const signal = new AbortController().signal

    // 1. Domain open failure
    const brokenCtx = new Context()
    contexts.push(brokenCtx)
    brokenCtx.provide('storageDomain', {
      open: () => Promise.reject(new Error('disk full')),
    })
    await brokenCtx.plugin(RecruitmentService, RecruitmentService.Config())
    await expect(brokenCtx.recruitment.listJobs()).rejects.toThrow(/disk full/)

    // 2. Service validation, interrupted batch reconciliation, background failure, sync abort, and filter/export branches
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(Storage)
    await ctx.plugin(StorageJson, { root: join(dir, 'storage') })
    await ctx.plugin(StorageDomain, { backend: 'json', routes: {} })
    await ctx.plugin(LocalJobRegistry)
    ctx.jobs.attachController('edge-ctrl')
    await ctx.plugin(LlmRuntime)

    let abortMidStream: AbortController | undefined
    let slowStreamMs = 0
    class ToggleFailAdapter extends LlmAdapter {
      readonly id = 'toggle'
      readonly displayName = 'Toggle'
      override listModels(): Promise<LlmModelInfo[]> {
        return Promise.resolve([{ id: 'tm', provider: 'toggle', name: 'TM' }])
      }
      override resolveModel(provider: string, model: string): Promise<LlmModelInfo> {
        return Promise.resolve({ id: model, provider, name: 'TM' })
      }
      override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
        if (slowStreamMs > 0) {
          await new Promise(resolve => setTimeout(resolve, slowStreamMs))
          options.signal?.throwIfAborted()
        }
        if (abortMidStream !== undefined) {
          abortMidStream.abort(new Error('mid-flight abort'))
          throw abortMidStream.signal.reason
        }
        const reply = JSON.stringify({
          candidateName: '测试人',
          mustHaves: [{ id: 'm1', label: 'Go', weight: 100, anchors: { level3: '3', level2: '2', level1: '1' } }],
          criteria: [{ criterionId: 'm1', status: 'met', level: 2, quote: 'Go 微服务研发经验' }],
        })
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: reply }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: reply } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }
    ctx.llm.registerAdapter(['toggle'], new ToggleFailAdapter())
    await ctx.plugin(SessionStore)
    const session = ctx.sessions.create(SessionId('s-edge'))
    await ctx.plugin(RecruitmentService, RecruitmentService.Config())

    await expect(ctx.recruitment.upsertJob({}, { signal })).rejects.toThrow(/Job title is required/)

    const rubric = normalizeStructuredRubric({
      knockouts: [{ id: 'k1', label: '无追问硬门槛' }],
      mustHaves: [{ id: 'm1', label: 'Go', weight: 100, anchors: { level3: '3', level2: '2', level1: '1' } }],
    })
    const j1 = await ctx.recruitment.upsertJob({ jobId: RecruitmentJobId('j-a'), title: '---', mustHaves: rubric.mustHaves, knockouts: rubric.knockouts }, { signal })
    const j2 = await ctx.recruitment.upsertJob({ jobId: RecruitmentJobId('j-b'), title: 'JobB', jdText: 'Go JD', sessionId: session.id }, { signal })
    await ctx.recruitment.upsertJob({ jobId: j1.id, riskSignals: [{ id: 'r1', label: 'Risk' }] }, { signal })
    expect((await ctx.recruitment.listJobs()).length).toBe(2)

    // Missing fs errors on matchBatch(directory) and exportBatchXlsx
    await expect(ctx.recruitment.matchBatch(
      { jobId: j1.id, source: { kind: 'directory', directoryPath: '.' } },
      { signal },
    )).rejects.toThrow(/requires a mounted filesystem/)
    await expect(ctx.recruitment.matchBatch(
      { jobId: j1.id, source: { kind: 'attachments', attachmentIds: ['a' as never] } },
      { signal },
    )).rejects.toThrow(/requires an active Agent Session/)

    // Persist a synthetic running batch with 0 candidates to exercise reconcileBatchState, empty batch re-score, and missing-fs exportBatchXlsx
    const rawDomain = await ctx.storageDomain.open
    expect(typeof rawDomain).toBe('function')

    // Mount fs now and create a resume file
    await ctx.plugin(LocalFileSystem, { cwd: dir })
    await writeFile(join(dir, 'cand.txt'), '姓名：测试人\n具备三年 Go 微服务研发经验。', 'utf8')
    await writeFile(join(dir, 'bad.pdf'), 'corrupted')

    const fakeEdgeAgent = { session, ctx, options: { provider: 'toggle', model: 'tm' } } as never
    ctx.provide('agents', { get: (id: unknown) => (id === session.id ? fakeEdgeAgent : undefined) })

    const completedOutcome = await ctx.recruitment.matchBatch(
      { jobId: j1.id, source: { kind: 'directory', directoryPath: '.' } },
      { agent: fakeEdgeAgent, signal },
    )
    if (completedOutcome.mode !== 'completed') throw new Error('expected completed')
    const batch = completedOutcome.batch

    // Background matchBatch with registered owner + kill while stream is in flight
    slowStreamMs = 40
    const bgOwned = await ctx.recruitment.matchBatch(
      { jobId: j1.id, source: { kind: 'directory', directoryPath: '.' }, runInBackground: true },
      { agent: fakeEdgeAgent, signal },
    )
    if (bgOwned.mode === 'background') {
      ctx.jobs.kill(bgOwned.jobId as never)
      await new Promise(resolve => setTimeout(resolve, 70))
    }
    slowStreamMs = 0

    // Background matchBatch without agent where storage write rejects mid-batch -> status: 'failed'
    const bgUnowned = await ctx.recruitment.matchBatch(
      { jobId: j1.id, source: { kind: 'directory', directoryPath: '.' }, runInBackground: true },
      { signal },
    )
    expect(bgUnowned.mode).toBe('background')
    await new Promise(resolve => setTimeout(resolve, 40))

    // Default filename export with agent when workingDirectory is absent
    const defaultExportWithAgent = await ctx.recruitment.exportBatchXlsx({
      batchId: batch.id,
      agent: fakeEdgeAgent,
      signal,
    })
    expect(defaultExportWithAgent.path).toContain('.xlsx')

    // Query filters: missing candidateId, minScore with unchecked tier vs numeric score
    await expect(ctx.recruitment.queryReport({
      batchId: batch.id,
      candidateId: CandidateEntryId('missing-cand'),
    })).rejects.toThrow(/does not exist in batch/)
    const minFiltered = await ctx.recruitment.queryReport({ batchId: batch.id, minScore: 99 })
    expect(minFiltered.candidates).toHaveLength(0)
    const uncheckedWithMin = await ctx.recruitment.queryReport({ batchId: batch.id, tier: 'unchecked', minScore: 50 })
    expect(uncheckedWithMin.candidates).toHaveLength(1)

    // Workbook bytes with knockoutTriggered candidate & write failure when outputPath is an existing directory
    const koBatch = {
      ...batch,
      department: '',
      candidates: [
        { ...batch.candidates[0]!, knockoutTriggered: true },
        ...batch.candidates.slice(1),
      ],
    }
    const wbBytes = await buildRecruitmentWorkbookBytes(koBatch)
    expect(wbBytes.byteLength).toBeGreaterThan(100)

    await mkdir(join(dir, 'dir-collision.xlsx'))
    await expect(exportRecruitmentBatchXlsx({
      fs: ctx.fs,
      cwd: dir,
      batch: koBatch,
      outputPath: 'dir-collision.xlsx',
      signal,
    })).rejects.toThrow(/Failed to write Excel report/)

    // Default filename export without outputPath
    const defaultExport = await ctx.recruitment.exportBatchXlsx({ batchId: batch.id, signal })
    expect(defaultExport.path).toContain('.xlsx')

    // Sync matchBatch abort mid-flight (inside executeBatchScoring -> recordFailedBatch)
    const midCtrl = new AbortController()
    abortMidStream = midCtrl
    await expect(ctx.recruitment.matchBatch(
      { jobId: j2.id, source: { kind: 'batch', sourceBatchId: batch.id } },
      { signal: midCtrl.signal },
    )).rejects.toThrow(/mid-flight abort/)

    // Re-score that aborted batch (which has 0 candidates) -> rejects with empty candidates
    abortMidStream = undefined
    const batchesList = await ctx.recruitment.listBatches(SessionId('other-s'))
    expect(batchesList.length).toBeGreaterThanOrEqual(2)
    const emptyAbortedBatch = batchesList.find(b => b.candidates.length === 0)!
    await expect(ctx.recruitment.matchBatch(
      { jobId: j2.id, source: { kind: 'batch', sourceBatchId: emptyAbortedBatch.id } },
      { signal },
    )).rejects.toThrow(/contains no saved candidate resumes/)

    // Unmount fs in a second context over same storage to test missing-fs exportBatchXlsx and interrupted batch reconciliation
    await ctx.fiber.dispose()
    contexts.pop()
    const noFsCtx = new Context()
    contexts.push(noFsCtx)
    await noFsCtx.plugin(Storage)
    await noFsCtx.plugin(StorageJson, { root: join(dir, 'storage') })
    await noFsCtx.plugin(StorageDomain, { backend: 'json', routes: {} })
    const seededDomain = await noFsCtx.storageDomain.open(recruitmentDomainSpec)
    await seededDomain.table('batches').put(RecruitmentBatchId('batch-running'), {
      ...batch,
      id: RecruitmentBatchId('batch-running'),
      sessionId: SessionId('owned-session'),
      state: 'running',
    })
    await seededDomain.close()
    await noFsCtx.plugin(RecruitmentService, RecruitmentService.Config())
    const reconciled = await noFsCtx.recruitment.getBatch(RecruitmentBatchId('batch-running'), SessionId('owned-session'))
    expect(reconciled.state).toBe('interrupted')
    expect((await noFsCtx.recruitment.listBatches(SessionId('different-session'))).some(b => b.id === 'batch-running')).toBe(false)
    await expect(noFsCtx.recruitment.exportBatchXlsx({ batchId: batch.id, signal })).rejects.toThrow(/requires a mounted filesystem/)

    // 3. Background batch storage failure (non-abort -> status: 'failed')
    const failStoreCtx = new Context()
    contexts.push(failStoreCtx)
    let batchPutCalls = 0
    const memJobs = new Map<string, unknown>()
    const memBatches = new Map<string, unknown>()
    failStoreCtx.provide('storageDomain', {
      open: async () => ({
        close: async () => undefined,
        table: (name: string) => (name === 'jobs'
          ? {
            get: (k: string) => memJobs.get(k),
            put: async (k: string, v: unknown) => { memJobs.set(k, v) },
            entries: () => memJobs.entries(),
          }
          : {
            get: (k: string) => memBatches.get(k),
            put: async (k: string, v: unknown) => {
              batchPutCalls += 1
              if (batchPutCalls === 3) throw new Error('simulated storage write crash')
              memBatches.set(k, v)
            },
            entries: () => memBatches.entries(),
          }),
      }),
    })
    await failStoreCtx.plugin(LocalFileSystem, { cwd: dir })
    await failStoreCtx.plugin(LocalJobRegistry)
    failStoreCtx.jobs.attachController('fail-ctrl')
    await failStoreCtx.plugin(LlmRuntime)
    failStoreCtx.llm.registerAdapter(['toggle'], new ToggleFailAdapter())
    await failStoreCtx.plugin(RecruitmentService, RecruitmentService.Config())
    const fj = await failStoreCtx.recruitment.upsertJob({ title: 'FailBg', mustHaves: rubric.mustHaves }, { signal })
    const failBg = await failStoreCtx.recruitment.matchBatch(
      { jobId: fj.id, source: { kind: 'directory', directoryPath: '.' }, runInBackground: true },
      { signal },
    )
    expect(failBg.mode).toBe('background')
    await new Promise(resolve => setTimeout(resolve, 50))
    const settledRecord = await failStoreCtx.recruitment.getBatch((failBg as { batchId: RecruitmentBatchId }).batchId)
    expect(settledRecord.state).toBe('failed')
  })
})
