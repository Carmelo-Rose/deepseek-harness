import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import type { ImageAttachmentRef, SaveImageAttachment, StoredImageAttachment } from '@deepseek-ai/dsh-attachment'
import type {
  ImageGenerationRequest, ImageGenerationResumeRequest, ImageGenerationRunOptions,
  ImageGenerationRun, ImageGenerationSlot, ImageGenerationSnapshot,
} from '@deepseek-ai/dsh-image-generation'
import {
  CLOUD_MAIN_HAT_PROMPT, cloudMainCheckpointSchema, runCloudMainBranch,
} from '../src/cloud-main.ts'
import type { CloudMainCheckpoint, CloudMainRun, CloudMainClassification } from '../src/cloud-main.ts'
import { ProductPipelineStateFailure } from '../src/job-state-error.ts'
import type { SourceImage } from '../src/prepare.ts'
import * as watermark from '../src/ai-watermark.ts'
import { ProductFontError } from '../src/product-font.ts'
import { runProductSet } from '../src/pipeline.ts'
import { DISABLED_ANGLE_VISION_CONFIG } from '../src/vision-angle.ts'
import { DISABLED_ANGLE_PROTOTYPE_CONFIG } from '../src/angle-reference.ts'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

function digest(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

async function fixture(names: readonly string[] = ['rear']) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-cloud-main-'))
  roots.push(root)
  const folder = join(root, 'product')
  const originalDir = join(folder, '原图')
  await mkdir(originalDir, { recursive: true })
  const original = await sharp({ create: { width: 120, height: 80, channels: 3, background: '#253350' } }).png().toBuffer()
  for (const name of names) await writeFile(join(originalDir, name + '.png'), original)
  const bytes = new Map<string, StoredImageAttachment>()
  let next = 0
  const saveImage = vi.fn(async (input: SaveImageAttachment): Promise<ImageAttachmentRef> => {
    const metadata = await sharp(input.data).metadata()
    const ref: ImageAttachmentRef = {
      attachmentId: AttachmentId('cloud-test-' + String(++next)), mediaType: input.mediaType,
      bytes: input.data.length, width: metadata.width, height: metadata.height,
      ...(input.name === undefined ? {} : { name: input.name }),
    }
    bytes.set(ref.attachmentId, { ref, data: input.data })
    return ref
  })
  const readImage = vi.fn(async (ref: ImageAttachmentRef): Promise<StoredImageAttachment> => {
    const stored = bytes.get(ref.attachmentId)
    if (stored === undefined) throw new Error('missing attachment')
    return stored
  })
  const native = await sharp({ create: { width: 1254, height: 1254, channels: 3, background: '#ffffff' } }).png().toBuffer()
  const output = await saveImage({ data: native, mediaType: 'image/png' })
  saveImage.mockClear()
  const deadline = Date.now() + 600_000
  const success = (): ImageGenerationSnapshot => ({
    slots: [{ index: 0, status: 'succeeded', attempt: 1, image: output, taskId: 'task-original' }],
    succeeded: 1, failed: 0, stopped: false, model: 'gpt-image-2.5',
  })
  const generate = vi.fn((_request: ImageGenerationRequest, options?: ImageGenerationRunOptions): ImageGenerationRun => ({
    result: Promise.resolve().then(async () => {
      await options?.onTaskAccepted?.({ slotIndex: 0, taskId: 'task-original', model: 'gpt-image-2.5', deadline })
      return success()
    }), cancel() {},
  }))
  const resume = vi.fn((_request: ImageGenerationResumeRequest, _options?: ImageGenerationRunOptions): ImageGenerationRun => ({
    result: Promise.resolve(success()), cancel() {},
  }))
  const saved = new Map<string, CloudMainCheckpoint>()
  const save = vi.fn(async (checkpoint: CloudMainCheckpoint) => { saved.set(checkpoint.stem, structuredClone(checkpoint)) })
  const checkpoint = { read: vi.fn(async (stem: string) => saved.get(stem)), save }
  const consume = vi.fn(async () => {})
  const onModelInput = vi.fn(async () => {})
  const cloud: CloudMainRun = {
    config: {
      model: 'gpt-image-2.5', promptVersion: 'shadow-v1', prompt: CLOUD_MAIN_HAT_PROMPT,
      concurrency: 2, referenceMaxEdge: 2000, referenceJpegQuality: 95,
      sourceVisionMaxTokens: 256, classificationVersion: 'full-detail-v1',
      classifier: DISABLED_ANGLE_VISION_CONFIG,
    },
    vendor: { generate, resume }, attachments: { saveImage, readImage }, checkpoint,
    deadline, consume, onModelInput,
    classify: vi.fn(async (source: SourceImage): Promise<CloudMainClassification> => ({
      kind: source.stem.startsWith('macro') ? 'detail' : 'full', confidence: 0.95, reason: source.stem,
    })),
  }
  const run = (patch: Partial<CloudMainRun> = {}, onlyMain?: readonly string[]) => runCloudMainBranch({
    ...cloud, ...patch, originalDir, stagingRoot: join(root, 'stage'), onlyMain,
    signal: new AbortController().signal,
  })
  return { root, folder, originalDir, original, cloud, run, saved, save, generate, resume, consume, onModelInput, output, deadline }
}

describe('cloud original selection and refinement', () => {
  it('keeps complete rear views, excludes unnamed and named details, and produces reviewed 800 PNGs', async () => {
    const f = await fixture(['rear', 'macro-unlabelled', 'x_1'])
    const result = await f.run()
    expect(result.records.map(record => record.stem)).toEqual(['rear'])
    expect(result.failedMain).toEqual([])
    expect(result.warnings.join('\n')).toContain('macro-unlabelled.png')
    expect(result.warnings.join('\n')).toContain('x_1.png')
    expect(f.generate).toHaveBeenCalledTimes(1)
    expect(f.generate.mock.calls[0]?.[0]).toMatchObject({
      model: 'gpt-image-2.5', aspectRatio: '1:1', variants: 1,
      replyType: 'async', maxAttempts: 1, referenceImages: [f.saved.get('rear')?.sourceAttachment],
    })
    await expect(sharp(join(f.root, 'stage', '主图', 'rear.png')).metadata()).resolves.toMatchObject({ width: 800, height: 800, format: 'png' })
    expect(await readFile(join(f.originalDir, 'rear.png'))).toEqual(f.original)
    expect(result.records[0]).toMatchObject({ actualVersion: 'cloud-reference-v1', sourceHash: digest(f.original), model: 'gpt-image-2.5' })
    expect(result.records[0]?.qa).toContain('review-required')
    expect(result.records[0]?.qa).not.toContain('product_delta_max')
    expect(f.onModelInput).toHaveBeenCalledTimes(3)
    expect(f.consume).toHaveBeenCalledTimes(1)
  })

  it('sends the configured HD tier and quality and delivers the configured edge', async () => {
    const f = await fixture()
    const config = { ...f.cloud.config, model: 'gpt-image-2-vip', imageSize: '2K', quality: 'medium', outputSize: 1440 } as const
    const result = await f.run({ config })
    expect(result.failedMain).toEqual([])
    expect(f.generate.mock.calls[0]?.[0]).toMatchObject({
      model: 'gpt-image-2-vip', aspectRatio: '1:1', imageSize: '2K', quality: 'medium',
    })
    await expect(sharp(join(f.root, 'stage', '主图', 'rear.png')).metadata()).resolves.toMatchObject({ width: 1440, height: 1440, format: 'png' })
  })

  it('requires explicit onlyMain selection for unknowns and still refuses known detail crops', async () => {
    const f = await fixture(['uncertain'])
    const classify: CloudMainRun['classify'] = async () => ({ kind: 'unknown', confidence: 0.3, reason: 'obscured' })
    const unknown = await f.run({ classify }, [])
    expect(unknown.failedMain[0]?.reason).toContain('manual selection')
    expect(f.generate).not.toHaveBeenCalled()
    const selected = await f.run({ classify }, ['uncertain'])
    expect(selected.records[0]?.manualSelection).toBe(true)
    expect(f.generate).toHaveBeenCalledTimes(1)
    const detail = await fixture(['macro'])
    expect((await detail.run({}, ['macro'])).failedMain[0]?.reason).toContain('detail crop')
    expect(detail.generate).not.toHaveBeenCalled()
  })

  it('reuses source-hash classifications and invalidates them for a changed original', async () => {
    const f = await fixture()
    const cache = new Map<string, { kind: 'full'; confidence: number; reason: string }>()
    const classificationCache: NonNullable<CloudMainRun['classificationCache']> = {
      read: async (hash, key) => cache.get(hash + key),
      save: async (hash, key, result) => { if (result.kind === 'full') cache.set(hash + key, { ...result, kind: 'full' }) },
    }
    await f.run({ classificationCache })
    f.saved.clear()
    f.onModelInput.mockClear()
    await f.run({ classificationCache })
    expect(f.onModelInput).toHaveBeenCalledTimes(1)
    const changed = await sharp({ create: { width: 80, height: 80, channels: 3, background: '#ffeecc' } }).png().toBuffer()
    await writeFile(join(f.originalDir, 'rear.png'), changed)
    f.saved.clear()
    f.onModelInput.mockClear()
    await f.run({ classificationCache })
    expect(f.onModelInput).toHaveBeenCalledTimes(2)
  })
})

describe('cloud slot checkpoints', () => {
  it('resumes an accepted task after restart without generate or a new model input', async () => {
    const f = await fixture()
    await f.run()
    const checkpoint = f.saved.get('rear')!
    delete checkpoint.resultAttachment
    delete checkpoint.record
    checkpoint.state = 'accepted'
    f.saved.set('rear', checkpoint)
    f.generate.mockClear()
    f.onModelInput.mockClear()
    const result = await f.run()
    expect(result.records).toHaveLength(1)
    expect(f.generate).not.toHaveBeenCalled()
    expect(f.resume).toHaveBeenCalledWith({ taskId: 'task-original', model: 'gpt-image-2.5' }, expect.objectContaining({ deadline: f.deadline }))
    expect(f.onModelInput).not.toHaveBeenCalled()
  })

  it('reuses a committed native attachment after publication fails, with no vendor call', async () => {
    const f = await fixture()
    const onRecord = vi.fn(async () => { throw new Error('share disconnected') })
    expect((await f.run({ onRecord })).failedMain[0]?.reason).toContain('share disconnected')
    expect(f.saved.get('rear')?.state).toBe('written')
    f.generate.mockClear()
    const result = await f.run({ onRecord: async () => {} })
    expect(result.records).toHaveLength(1)
    expect(f.generate).not.toHaveBeenCalled()
    expect(f.resume).not.toHaveBeenCalled()
    expect(f.saved.get('rear')?.state).toBe('published')
  })

  it('ends an unfinished no-taskId submission as unknown instead of re-billing', async () => {
    const f = await fixture()
    await f.run()
    const checkpoint = f.saved.get('rear')!
    delete checkpoint.resultAttachment
    delete checkpoint.record
    delete checkpoint.taskId
    checkpoint.state = 'submitting'
    f.generate.mockClear()
    f.resume.mockClear()
    const result = await f.run()
    expect(result.failedMain[0]?.reason).toContain('acceptance is unknown')
    expect(f.generate).not.toHaveBeenCalled()
    expect(f.resume).not.toHaveBeenCalled()
  })

  it('preserves an accepted cloud task on host suspension and resumes it once', async () => {
    const f = await fixture()
    const accepted = deferred()
    const controller = new AbortController()
    const generate = vi.fn((_request: ImageGenerationRequest, options?: ImageGenerationRunOptions): ImageGenerationRun => ({
      result: Promise.resolve().then(async () => {
        await options?.onTaskAccepted?.({ slotIndex: 0, taskId: 'task-original', model: 'gpt-image-2.5', deadline: f.deadline })
        accepted.resolve()
        return await new Promise<ImageGenerationSnapshot>((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => {
            const reason: unknown = options.signal?.reason
            reject(reason instanceof Error ? reason : new Error('aborted'))
          }, { once: true })
        })
      }), cancel() {},
    }))
    const pending = runCloudMainBranch({
      ...f.cloud, vendor: { generate, resume: f.resume }, originalDir: f.originalDir,
      stagingRoot: join(f.root, 'stage'), onlyMain: undefined, signal: controller.signal,
    })
    await accepted.promise
    const suspended = new Error('host stopping')
    suspended.name = 'ProductPipelineSuspended'
    controller.abort(suspended)
    await expect(pending).rejects.toBe(suspended)
    expect(f.saved.get('rear')).toMatchObject({ state: 'accepted', taskId: 'task-original' })
    expect((await f.run()).records).toHaveLength(1)
    expect(f.generate).not.toHaveBeenCalled()
    expect(f.resume).toHaveBeenCalledTimes(1)
  })

  it('collects an accepted task while a fresh source waits for its owner, then plans only new submissions', async () => {
    const f = await fixture(['accepted', 'fresh'])
    await f.run()
    const checkpoint = f.saved.get('accepted')!
    delete checkpoint.resultAttachment
    delete checkpoint.record
    checkpoint.state = 'accepted'
    f.saved.delete('fresh')
    f.generate.mockClear()
    const ownerReady = deferred()
    const recovered = deferred()
    const plans: Array<{ eligible: number; pending: number }> = []
    const pending = f.run({
      onModelInput: async () => { await ownerReady.promise },
      onRecord: async (record) => { if (record.stem === 'accepted') recovered.resolve() },
      onPlan: async (plan) => { plans.push(plan) },
    })
    try {
      await recovered.promise
      expect(f.generate).not.toHaveBeenCalled()
      expect(f.resume).toHaveBeenCalledTimes(1)
      expect(plans).toEqual([])
    } finally {
      ownerReady.resolve()
    }
    expect((await pending).records).toHaveLength(2)
    expect(plans).toEqual([{ eligible: 2, pending: 1, model: 'gpt-image-2.5', sourceStems: ['accepted', 'fresh'] }])
    expect(f.generate).toHaveBeenCalledTimes(1)
  })

  it('denies fresh submissions as one plan while still collecting an accepted result', async () => {
    const f = await fixture(['accepted', 'new'])
    await f.run()
    for (const stem of ['accepted', 'new']) {
      const checkpoint = f.saved.get(stem)!
      delete checkpoint.resultAttachment
      delete checkpoint.record
      checkpoint.state = stem === 'accepted' ? 'accepted' : 'classified'
      if (stem === 'new') delete checkpoint.taskId
    }
    f.generate.mockClear()
    const onPlan = vi.fn(async () => { throw new Error('image quota exhausted') })
    const result = await f.run({ onPlan })
    expect(result.records.map(record => record.stem)).toEqual(['accepted'])
    expect(result.failedMain).toEqual([{ stem: 'new', name: 'new.png', reason: 'image quota exhausted', reasonCode: 'generation-failed', attempts: 1, retryable: false }])
    expect(onPlan).toHaveBeenCalledTimes(1)
    expect(f.generate).not.toHaveBeenCalled()
    expect(f.resume).toHaveBeenCalledTimes(1)
  })

  it('rejects changed frozen originals and incomplete durable acceptance data', async () => {
    const f = await fixture()
    await expect(f.run({ sourceManifest: [{ stem: 'rear', name: 'rear.png', hash: 'different' }] })).rejects.toThrow('missing or changed')
    expect(f.generate).not.toHaveBeenCalled()
    await f.run()
    const checkpoint = f.saved.get('rear')!
    delete checkpoint.taskId
    checkpoint.state = 'accepted'
    expect(() => cloudMainCheckpointSchema.parse(checkpoint)).toThrow('requires taskId')
  })
})

describe('cloud and local branch independence', () => {
  function productInput(f: Awaited<ReturnType<typeof fixture>>) {
    return {
      sourceFolder: f.folder, relativePath: 'product', workflowId: 'no-detail-template',
      onlyMain: undefined, retryMain: false, onlySlots: undefined,
      stagingRoot: join(f.root, 'stage'), detailFolder: join(f.root, 'published'),
      mainBackend: 'cloud' as const, cloudMain: f.cloud,
      workflowsDir: 'unused', templatesDir: 'unused', shadowsDir: 'unused',
      signal: new AbortController().signal, perFolderCutouts: 2, paidSlotConcurrency: 2,
      paidSlotsEnabled: true, angleVision: DISABLED_ANGLE_VISION_CONFIG,
      anglePrototype: DISABLED_ANGLE_PROTOTYPE_CONFIG,
    }
  }

  it('runs main with no local clients, credentials or detail template', async () => {
    const f = await fixture()
    const resolveLocal = vi.fn(async () => { throw new Error('local must stay unused') })
    const result = await runProductSet({ ...productInput(f), range: 'main', resolveLocal })
    expect(result.mains).toHaveLength(1)
    expect(result.skus).toEqual([])
    expect(result.failedBranches).toEqual([])
    expect(resolveLocal).not.toHaveBeenCalled()
    await expect(sharp(join(f.root, 'published', '主图', 'rear.png')).metadata()).resolves.toMatchObject({ width: 800, height: 800 })
  })

  it('keeps a cloud main unpublished when its watermark or packaged font fails', async () => {
    const f = await fixture()
    const spy = vi.spyOn(watermark, 'applyAiWatermark')
    try {
      spy.mockRejectedValue(new Error('render exploded'))
      const rendered = await runProductSet({ ...productInput(f), range: 'main' })
      expect(rendered.mains).toEqual([])
      expect(rendered.failedBranches).toEqual([])
      expect(rendered.failedMain[0]?.reason).toContain('render exploded')
      await expect(readFile(join(f.root, 'published', '主图', 'rear.png'))).rejects.toMatchObject({ code: 'ENOENT' })
      spy.mockRejectedValue(new ProductFontError('face missing'))
      const font = await runProductSet({ ...productInput(f), range: 'main' })
      expect(font.failedMain[0]?.reason).toContain('face missing')
      expect(font.failedBranches).toEqual([])
    } finally {
      spy.mockRestore()
    }
  })

  it('preserves an existing cloud output when another frozen original changes before publication', async () => {
    const f = await fixture()
    const destination = join(f.root, 'published', '主图')
    await mkdir(destination, { recursive: true })
    await writeFile(join(destination, 'rear.png'), 'previous published output')
    const assertSourceVersion = vi.fn(async () => { throw new Error('another original changed before publication') })
    const onPublished = vi.fn(async () => {})
    const result = await runProductSet({ ...productInput(f), range: 'main', assertSourceVersion, onPublished })
    expect(result.failedMain[0]?.reason).toContain('another original changed before publication')
    expect(result.mains).toEqual([])
    expect(assertSourceVersion).toHaveBeenCalledTimes(1)
    expect(onPublished).not.toHaveBeenCalled()
    expect((await readFile(join(destination, 'rear.png'))).toString('utf8')).toBe('previous published output')
  })

  it('records only the successfully published cloud file when another original fails', async () => {
    const f = await fixture(['good', 'bad'])
    const vendor: CloudMainRun['vendor'] = {
      resume: f.resume,
      generate: (request, options) => {
        const reference = request.referenceImages?.[0]
        if (typeof reference !== 'string' && reference?.name === 'bad.png') return {
          result: Promise.resolve({ slots: [{ index: 0, status: 'failed', attempt: 1, error: 'vendor refused', errorCode: 'vendor-task-failed' }],
            succeeded: 0, failed: 1, stopped: false, model: 'gpt-image-2.5' }), cancel() {},
        }
        return f.generate(request, options)
      },
    }
    const onPublished = vi.fn(async () => {})
    const result = await runProductSet({ ...productInput(f), range: 'main', cloudMain: { ...f.cloud, vendor }, onPublished })
    expect(result.mains.map(record => record.stem)).toEqual(['good'])
    expect(result.failedMain.map(record => record.stem)).toEqual(['bad'])
    expect(onPublished).toHaveBeenCalledExactlyOnceWith('main', ['good.png'])
    await expect(readFile(join(f.root, 'published', '主图', 'good.png'))).resolves.toBeInstanceOf(Buffer)
    await expect(readFile(join(f.root, 'published', '主图', 'bad.png'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('does not record publication when copying a cloud output to the destination fails', async () => {
    const f = await fixture()
    await mkdir(join(f.root, 'published'), { recursive: true })
    await writeFile(join(f.root, 'published', '主图'), 'destination is a file')
    const onPublished = vi.fn(async () => {})
    await expect(runProductSet({ ...productInput(f), range: 'main', onPublished })).rejects.toBeInstanceOf(ProductPipelineStateFailure)
    expect(onPublished).not.toHaveBeenCalled()
    expect((await readFile(join(f.root, 'published', '主图'))).toString('utf8')).toBe('destination is a file')
  })

  it('publishes the cloud main while local preparation is pending, then reports its failure alone', async () => {
    const f = await fixture()
    const releaseLocal = deferred()
    const mainPublished = deferred()
    const resolveLocal = vi.fn(async () => { await releaseLocal.promise; throw new Error('cutout disconnected') })
    let settled = false
    const pending = runProductSet({
      ...productInput(f), range: 'main-sku', resolveLocal,
      cloudMain: { ...f.cloud, onRecord: async () => { mainPublished.resolve() } },
    }).then((result) => { settled = true; return result })
    try {
      await mainPublished.promise
      expect(settled).toBe(false)
      await expect(readFile(join(f.root, 'published', '主图', 'rear.png'))).resolves.toBeInstanceOf(Buffer)
    } finally {
      releaseLocal.resolve()
    }
    const result = await pending
    expect(result.mains).toHaveLength(1)
    expect(result.failedBranches).toEqual([{ branch: 'sku', reason: 'cutout disconnected' }])
    expect(f.generate).toHaveBeenCalledTimes(1)
  })
})

describe('durable cloud storage faults', () => {
  it('retains the generated attachment after a staging write fails and restores without another generation or charge', async () => {
    const f = await fixture()
    const blocked = join(f.root, 'stage', '主图', 'rear.png')
    await mkdir(blocked, { recursive: true })
    const charges = new Set<string>()
    const consume = vi.fn(async (stem: string, sourceHash: string) => { charges.add(stem + ':' + sourceHash) })
    await expect(f.run({ consume })).rejects.toBeInstanceOf(ProductPipelineStateFailure)
    expect(f.saved.get('rear')?.state).toBe('generated')
    expect(f.saved.get('rear')?.resultAttachment).toBeDefined()
    expect(charges.size).toBe(1)
    await rm(blocked, { recursive: true })
    expect((await f.run({ consume })).records).toHaveLength(1)
    expect(f.generate).toHaveBeenCalledTimes(1)
    expect(f.resume).not.toHaveBeenCalled()
    expect(charges.size).toBe(1)
  })
})

describe('cloud failed task retries', () => {
  const RAW = '{"status":"failed","error":"generate failed"}'

  const failed = (taskId: string, patch: Partial<ImageGenerationSlot> = {}): ImageGenerationSnapshot => ({
    slots: [{
      index: 0, status: 'failed', attempt: 1, taskId, error: 'generate failed', errorSource: 'vendor',
      errorCode: 'vendor-task-failed', errorDetail: 'generate failed', errorRaw: RAW, ...patch,
    }],
    succeeded: 0, failed: 1, stopped: false, model: 'gpt-image-2.5',
  })

  /** Generate stub: each call accepts `task-N` and then settles as the matching outcome; later calls succeed. */
  function scripted(f: Awaited<ReturnType<typeof fixture>>, outcomes: readonly (ImageGenerationSnapshot | 'ok')[]) {
    let call = 0
    return vi.fn((_request: ImageGenerationRequest, options?: ImageGenerationRunOptions): ImageGenerationRun => {
      const outcome = outcomes[call] ?? 'ok'
      call += 1
      const taskId = `task-${String(call)}`
      return {
        result: Promise.resolve().then(async (): Promise<ImageGenerationSnapshot> => {
          await options?.onTaskAccepted?.({ slotIndex: 0, taskId, model: 'gpt-image-2.5', deadline: f.deadline })
          if (outcome !== 'ok') return outcome
          return { slots: [{ index: 0, status: 'succeeded', attempt: 1, image: f.output, taskId }], succeeded: 1, failed: 0, stopped: false, model: 'gpt-image-2.5' }
        }),
        cancel() {},
      }
    })
  }

  const retrying = (f: Awaited<ReturnType<typeof fixture>>, generate: ReturnType<typeof scripted>, retries: number, delay = 0) => ({
    config: { ...f.cloud.config, failedTaskRetries: retries, failedTaskRetryDelayMs: delay },
    vendor: { generate, resume: f.resume },
  })

  it('submits a replacement task after the vendor declares one failed and keeps the vendor answer', async () => {
    const f = await fixture()
    const generate = scripted(f, [failed('task-1')])
    const assertOwnerActive = vi.fn()
    const result = await f.run({ ...retrying(f, generate, 1), assertOwnerActive })
    expect(result.failedMain).toEqual([])
    expect(result.records[0]).toMatchObject({ stem: 'rear', attempts: 2, taskId: 'task-2' })
    expect(generate).toHaveBeenCalledTimes(2)
    expect(f.onModelInput).toHaveBeenCalledTimes(3)
    expect(assertOwnerActive).toHaveBeenCalledTimes(3)
    expect(f.consume).toHaveBeenCalledTimes(1)
    const checkpoint = f.saved.get('rear')
    expect(checkpoint).toMatchObject({
      state: 'published', attempts: 2,
      failureLog: [{
        attempt: 1, taskId: 'task-1', error: 'generate failed', errorSource: 'vendor', errorCode: 'vendor-task-failed',
        errorDetail: 'generate failed', errorRaw: RAW,
      }],
    })
    expect(checkpoint).not.toHaveProperty('reason')
  })

  it('reports the retry count with the vendor reason once the retries are spent', async () => {
    const f = await fixture()
    const generate = scripted(f, [failed('task-1'), failed('task-2'), failed('task-3'), 'ok'])
    const result = await f.run(retrying(f, generate, 2))
    expect(generate).toHaveBeenCalledTimes(3)
    expect(result.records).toEqual([])
    expect(result.failedMain[0]).toMatchObject({ stem: 'rear', reasonCode: 'generation-failed', attempts: 3, retryable: true })
    expect(result.failedMain[0]?.reason).toBe('generate failed（云端已自动重试 2 次仍失败）')
    const checkpoint = f.saved.get('rear')
    expect(checkpoint).toMatchObject({ state: 'failed', taskId: 'task-3', reason: 'generate failed' })
    expect(checkpoint?.failureLog?.map(item => [item.attempt, item.taskId, item.errorRaw])).toEqual([
      [1, 'task-1', RAW], [2, 'task-2', RAW], [3, 'task-3', RAW],
    ])
    expect(f.consume).not.toHaveBeenCalled()
  })

  it('does not retry when the frozen config has no retry budget, but still keeps the vendor answer', async () => {
    const f = await fixture()
    const generate = scripted(f, [failed('task-1'), 'ok'])
    const result = await f.run({ vendor: { generate, resume: f.resume } })
    expect(generate).toHaveBeenCalledTimes(1)
    expect(result.failedMain[0]?.reason).toBe('generate failed')
    expect(f.saved.get('rear')).toMatchObject({ state: 'failed', failureLog: [{ attempt: 1, errorRaw: RAW }] })
  })

  it('does not retry a failure the vendor did not declare as a failed task', async () => {
    const f = await fixture()
    const generate = scripted(f, [failed('task-1', { errorCode: 'deadline-exceeded', error: 'deadline passed' }), 'ok'])
    const result = await f.run(retrying(f, generate, 2))
    expect(generate).toHaveBeenCalledTimes(1)
    expect(result.failedMain[0]?.reason).toBe('deadline passed')
    expect(result.failedMain[0]).toMatchObject({ attempts: 1, retryable: false })
    expect(f.saved.get('rear')).toMatchObject({ state: 'accepted', taskId: 'task-1', failureLog: [{ errorCode: 'deadline-exceeded' }] })
  })

  it('settles a confirmed moderation violation without a replacement task', async () => {
    const f = await fixture()
    const code = 'vendor-task-violation'
    const generate = scripted(f, [failed('task-1', { errorCode: code, error: 'content policy' })])
    const result = await f.run(retrying(f, generate, 2))
    expect(result.failedMain[0]).toMatchObject({ reason: 'content policy', attempts: 1, retryable: false })
    expect(f.saved.get('rear')).toMatchObject({ state: 'failed', taskId: 'task-1', failureLog: [{ errorCode: code }] })
    expect(generate).toHaveBeenCalledTimes(1)
  })

  it('keeps the vendor reason when the retry delay would pass the job deadline', async () => {
    const f = await fixture()
    const generate = scripted(f, [failed('task-1'), 'ok'])
    const result = await f.run(retrying(f, generate, 2, 700_000))
    expect(generate).toHaveBeenCalledTimes(1)
    expect(result.failedMain[0]?.reason).toBe('generate failed')
  })

  it('waits the configured delay before the replacement task', async () => {
    const f = await fixture()
    const generate = scripted(f, [failed('task-1')])
    const started = Date.now()
    const result = await f.run(retrying(f, generate, 1, 40))
    expect(result.records).toHaveLength(1)
    expect(Date.now() - started).toBeGreaterThanOrEqual(35)
  })

  it('stops the wait for a replacement task when the run is aborted', async () => {
    const f = await fixture()
    const generate = scripted(f, [failed('task-1')])
    const controller = new AbortController()
    setTimeout(() => { controller.abort(new Error('host stopped')) }, 30)
    await expect(runCloudMainBranch({
      ...f.cloud, ...retrying(f, generate, 1, 60_000), originalDir: f.originalDir,
      stagingRoot: join(f.root, 'stage'), onlyMain: undefined, signal: controller.signal,
    })).rejects.toThrow('host stopped')
    expect(generate).toHaveBeenCalledTimes(1)
  })

  it('replaces an accepted task that fails on resume with a new submission', async () => {
    const f = await fixture()
    await f.run()
    const checkpoint = f.saved.get('rear')!
    delete checkpoint.resultAttachment
    delete checkpoint.record
    checkpoint.state = 'accepted'
    f.saved.set('rear', checkpoint)
    f.resume.mockReturnValueOnce({ result: Promise.resolve(failed('task-original')), cancel() {} })
    const generate = scripted(f, [])
    const result = await f.run(retrying(f, generate, 1))
    expect(result.records).toHaveLength(1)
    expect(f.resume).toHaveBeenCalledTimes(1)
    expect(generate).toHaveBeenCalledTimes(1)
    expect(f.saved.get('rear')).toMatchObject({ state: 'published', failureLog: [{ attempt: 1, taskId: 'task-original', errorRaw: RAW }] })
  })

  it('records a failure without a slot as the only failure-log entry', async () => {
    const f = await fixture()
    const generate = scripted(f, [{ slots: [], succeeded: 0, failed: 0, stopped: false, model: 'gpt-image-2.5' }])
    const result = await f.run(retrying(f, generate, 2))
    expect(generate).toHaveBeenCalledTimes(1)
    expect(result.failedMain[0]?.reason).toBe('cloud task returned no committed image')
    const entry = f.saved.get('rear')?.failureLog?.[0]
    expect(entry).toMatchObject({ attempt: 1, error: 'cloud task returned no committed image' })
    expect(entry).not.toHaveProperty('errorRaw')
  })
})

it('logs both images for a missing view and resumes without submitting a second recoloring', async () => {
  const f = await fixture(['rear', 'target'])
  const { listSourceImages } = await import('../src/prepare.ts')
  const sources = await listSourceImages(f.originalDir)
  const rear = sources.find(item => item.stem === 'rear')
  const color = sources.find(item => item.stem === 'target')
  if (!rear || !color) throw new Error('missing photo')
  const run = () => runCloudMainBranch({ ...f.cloud, frames: [{ target: rear, structure: rear, color }],
    originalDir: f.originalDir, stagingRoot: join(f.root, 'stage'), onlyMain: undefined, signal: new AbortController().signal })
  expect((await run()).records.map(record => record.fileName)).toEqual(['rear.png'])
  const saved = f.saved.get('rear')
  expect(saved?.colorReference?.name).toBe(color.name)
  expect(f.generate.mock.calls[0]?.[0].referenceImages).toEqual([saved?.structureReference, saved?.colorReference])
  expect(f.onModelInput).toHaveBeenCalledWith(expect.objectContaining({ kind: 'generation', colorReference: saved?.colorReference }))
  await run()
  expect(f.generate).toHaveBeenCalledTimes(1)
})
