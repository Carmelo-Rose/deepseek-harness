import { Buffer } from 'node:buffer'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { Context, Service } from '@deepseek-ai/cordis'
import type { Fiber } from '@deepseek-ai/cordis'
import { AttachmentId, AttachmentStore } from '@deepseek-ai/dsh-attachment'
import type { ImageAttachmentRef, SaveImageAttachment, StoredImageAttachment } from '@deepseek-ai/dsh-attachment'
import ImageGenerationService from '@deepseek-ai/dsh-image-generation'
import { IMAGE_REFERENCE_CLARIFY_USER_MESSAGE, IMAGE_REFERENCE_MODELS_USER_MESSAGE } from '@deepseek-ai/dsh-image-generation/reference-dispatch'
import { createLiveSession, MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { SESSION_FORMAT_VERSION, SessionId, SessionSeq } from '@deepseek-ai/dsh-session'
import type { SessionEvent, SessionHeader } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import type { KvTable } from '@deepseek-ai/dsh-storage-domain'
import { remoteMethods } from '@deepseek-ai/dsh-typert-protocol'
import type { ImageGenerationSnapshot } from '@deepseek-ai/dsh-image-generation'
import type { GrsaiModelStatusSnapshot } from '@deepseek-ai/dsh-grsai-model-status/types'
import type { Image2HistoryItem, Image2JobId, Image2SplitId } from '../src/types.ts'
import {
  IMAGE2_EFFORT_MODELS, IMAGE2_HD_SIZES, IMAGE2_LAYER_SPLIT_INSTRUCTION, IMAGE2_MODEL_CAPABILITIES,
  IMAGE2_MODEL_EFFORT_TIERS,
  image2JobEventDataOf, image2JobEventValueOf, image2ReferenceChoices, isImage2StoredModelSelection,
} from '../src/types.ts'
import Image2ModeService, {
  image2OpenJobsProjection, image2SlotReferences, isImage2ModelSelection, resolveImage2Model,
} from '../src/index.ts'
import { IMAGE2_BUILTIN_INSPIRATION } from '../src/inspiration-builtins.ts'
import { IMAGE_INSPIRATION_TEMPLATE_USAGE_BACKFILL_FILE, IMAGE_INSPIRATION_TEMPLATE_USAGE_FILE } from '../src/inspiration-usage.ts'
import { image2HistoryItemSchema, image2SavedTemplateSchema } from '../src/spec.ts'

const API_KEY_ENV = 'MONO_IMAGE_IMAGE2_TEST_KEY'
const BASE_URL = 'https://mono-image.example'

let ctx: Context
let image2Fiber: Fiber
let root: string | undefined
const contexts: Context[] = []

/** Bytes `readImage` hands back; the split suite puts a real collage here. */
let storedBytes: Uint8Array = new Uint8Array([1, 2, 3])

/** Every image committed through the store, in commit order. */
const savedImages: SaveImageAttachment[] = []

class MemoryStore extends AttachmentStore {
  readonly imageLimits = {
    maxImageBytes: 1024 * 1024,
    maxImagesPerMessage: 8,
    maxMessageImageBytes: 1024 * 1024,
    maxImagePixels: 4096,
    maxImageDimension: 2000,
    mediaTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const,
  }

  async validateImage(_input: SaveImageAttachment): Promise<void> {}

  async saveImage(input: SaveImageAttachment): Promise<ImageAttachmentRef> {
    const order = savedImages.push(input)
    return {
      attachmentId: AttachmentId(`sha256:${'ab'.repeat(31)}${String(order).padStart(2, '0')}`),
      mediaType: input.mediaType,
      bytes: input.data.byteLength,
      width: 64,
      height: 64,
      ...input.name === undefined ? {} : { name: input.name },
    }
  }

  async readImage(requested: ImageAttachmentRef, _signal?: AbortSignal): Promise<StoredImageAttachment> {
    return { data: storedBytes, ref: requested }
  }
}

const jsonResponse = (value: unknown): Response =>
  new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } })

const pngResponse = (): Response =>
  new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/png' } })

const stubOkVendor = (): void => {
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL) =>
    String(input).endsWith('/generate')
      ? jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
      : pngResponse()))
}

async function mount(): Promise<Context> {
  root = await mkdtemp(join(tmpdir(), 'dsh-image2-mode-'))
  const next = new Context()
  contexts.push(next)
  await next.plugin(SessionStore)
  await next.plugin(MemorySessionDataService)
  await next.plugin(Storage)
  await next.plugin(StorageJson, { root: join(root, 'storage') })
  await next.plugin(StorageDomain, { backend: 'json' })
  await next.plugin(MemoryStore)
  await next.plugin(ImageGenerationService, {
    baseUrl: BASE_URL,
    apiKeyEnv: API_KEY_ENV,
    pollIntervalMs: 1,
  })
  image2Fiber = await next.plugin(Image2ModeService)
  process.env[API_KEY_ENV] = 'sk-test'
  return next
}

beforeEach(async () => {
  ctx = await mount()
})

afterEach(async () => {
  storedBytes = new Uint8Array([1, 2, 3])
  savedImages.length = 0
  await Promise.all(contexts.splice(0).map(item => item.fiber.dispose()))
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  Reflect.deleteProperty(process.env, API_KEY_ENV)
})

describe('Image2ModeService', () => {
  it('records and reuses the removal mode after a partially completed batch', async () => {
    const session = await createLiveSession(ctx, { id: SessionId('logo-removal-partial') })
    const remove = vi.fn()
      .mockResolvedValueOnce({ data: new Uint8Array([1, 2, 3]), mediaType: 'image/png' })
      .mockRejectedValueOnce(new Error('Logo location is uncertain; image was not changed'))
      .mockResolvedValue({ data: new Uint8Array([1, 2, 3]), mediaType: 'image/png' })
    ctx.provide('imageLogoRemoval', { remove })
    const vendor = vi.spyOn(ctx.imageGeneration, 'generate')
    const result = await ctx.image2.generate({
      sessionId: session.id, prompt: '去 Logo', aspectRatio: '1:1', variants: 1,
      images: ['one.png', 'two.png'].map(name => ({ mediaType: 'image/png' as const, name, data: 'AQID' })),
      inspiration: { id: 'tpl-miniso-logo', origin: 'builtin' }, logoOperation: 'remove-logo',
    })
    if (!result.ok) throw new Error('logo removal job was refused')
    expect(result.value.snapshot.model).toBe('remove-logo')
    expect(result.value.snapshot.slots[0]?.image?.name).toBe('one-no-logo.png')
    expect(result.value.snapshot.slots[1]).toMatchObject({ status: 'failed', error: expect.stringContaining('uncertain') as string })
    const history = await ctx.image2.list({})
    expect(history.ok && history.value.items[0]?.snapshot).toMatchObject({ model: 'remove-logo', succeeded: 1, failed: 1 })
    const regenerated = await ctx.image2.regenerate({ sessionId: session.id, jobId: result.value.jobId })
    expect(regenerated.ok && regenerated.value.snapshot).toMatchObject({ model: 'remove-logo', succeeded: 2 })
    expect(remove).toHaveBeenCalledTimes(4)
    expect(vendor).not.toHaveBeenCalled()
  })

  it('keeps successful logo images when another source fails', async () => {
    const session = await createLiveSession(ctx, { id: SessionId('logo-partial-failure') })
    storedBytes = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#ffffff' } }).png().toBuffer()
    const encoded = Buffer.from(storedBytes).toString('base64')
    vi.spyOn(ctx.attachments, 'readImage').mockImplementation(async (ref) => {
      if (ref.name === 'broken.png') throw new Error('source unavailable')
      return { ref, data: storedBytes }
    })
    const vendor = vi.spyOn(ctx.imageGeneration, 'generate')
    const result = await ctx.image2.generate({
      sessionId: session.id, prompt: '添加Logo', aspectRatio: '1:1', variants: 8,
      images: [
        { mediaType: 'image/png', name: 'good.png', data: encoded },
        { mediaType: 'image/png', name: 'broken.png', data: encoded },
      ],
      inspiration: { id: 'tpl-miniso-logo', origin: 'builtin' },
    })
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('logo job was refused')
    expect(result.value.snapshot.slots.map(slot => slot.status)).toEqual(['succeeded', 'failed'])
    expect(result.value.snapshot.slots[1]?.error).toContain('source unavailable')
    expect(vendor).not.toHaveBeenCalled()
    const history = await ctx.image2.list({})
    expect(history.ok && history.value.items[0]?.snapshot.succeeded).toBe(1)
    expect(history.ok && history.value.items[0]?.snapshot.failed).toBe(1)
  })

  it('keeps active references and excludes retired models', () => {
    expect(image2ReferenceChoices('gpt-image-2.5')).toEqual([
      'gpt-image-2.6', 'nano-banana-fast', 'nano-banana-2-lite', 'nano-banana-2.1', 'nano-banana-3',
    ])
    expect(image2ReferenceChoices('gpt-image-2.6')).toEqual([
      'gpt-image-2.5', 'nano-banana-fast', 'nano-banana-2-lite', 'nano-banana-2.1', 'nano-banana-3',
    ])
    expect(image2ReferenceChoices('gpt-image-2.5-sunburst')).toContain('gpt-image-2.5')
    expect(image2ReferenceChoices('nano-banana-2.1')).toEqual([
      'gpt-image-2.5', 'gpt-image-2.6', 'nano-banana-fast', 'nano-banana-2-lite', 'nano-banana-3',
    ])
    expect(image2ReferenceChoices('nano-banana-3')).toEqual([
      'gpt-image-2.5', 'gpt-image-2.6', 'nano-banana-fast', 'nano-banana-2-lite', 'nano-banana-2.1',
    ])
  })

  it('writes GPT Image 2.6 reference results on referenceModelsV4 and keeps older lists on their fields', () => {
    const snapshot = {
      slots: [],
      succeeded: 0,
      failed: 0,
      stopped: false,
      model: 'gpt-image-2.5',
    }
    const event = {
      jobId: '00000000-0000-4000-8000-000000000026' as Image2JobId,
      prompt: '参考字段',
      aspectRatio: '1:1' as const,
      variants: 1 as const,
    }
    const withBanana = image2JobEventDataOf({
      ...event,
      snapshot: { ...snapshot, referenceModels: [{ model: 'nano-banana-2.1', status: 'generating' }] },
    })
    expect(withBanana.snapshot.referenceModelsV3?.map(item => item.model)).toEqual(['nano-banana-2.1'])
    expect(withBanana.snapshot.referenceModelsV4).toBeUndefined()
    const with26 = image2JobEventDataOf({
      ...event,
      snapshot: {
        ...snapshot,
        referenceModels: [
          { model: 'gpt-image-2', status: 'generating' },
          { model: 'gpt-image-2.6', status: 'generating' },
        ],
      },
    })
    expect(with26.snapshot.referenceModelsV4?.map(item => item.model)).toEqual(['gpt-image-2', 'gpt-image-2.6'])
    expect(with26.snapshot.referenceModelsV3).toBeUndefined()
    expect(with26.snapshot.referenceModelsV5).toBeUndefined()
    expect(image2JobEventValueOf(with26).snapshot.referenceModels?.map(item => item.model))
      .toEqual(['gpt-image-2', 'gpt-image-2.6'])
    expect(image2JobEventValueOf(withBanana).snapshot.referenceModels?.map(item => item.model))
      .toEqual(['nano-banana-2.1'])
    const withNano3 = image2JobEventDataOf({
      ...event,
      referenceModels: ['nano-banana-3'],
      snapshot: { ...snapshot, referenceModels: [{ model: 'nano-banana-3', status: 'generating', taskId: 'nano3-task' }] },
    })
    expect(withNano3.referenceModels).toEqual([])
    expect(withNano3.referenceModelsV2).toEqual(['nano-banana-3'])
    expect(withNano3.snapshot.referenceModels).toEqual([])
    expect(image2JobEventValueOf(withNano3).snapshot.referenceModels)
      .toEqual([{ model: 'nano-banana-3', status: 'generating', taskId: 'nano3-task' }])
  })

  it('keeps recovery and metering metadata out of the persisted session event', () => {
    const event = image2JobEventDataOf({
      jobId: '00000000-0000-4000-8000-000000000097' as Image2JobId,
      prompt: '猫', aspectRatio: '1:1', variants: 1,
      snapshot: { model: 'gpt-image-2.5', stopped: false, succeeded: 0, failed: 1,
        slots: [{ index: 0, status: 'failed', attempt: 1, taskId: 'vendor-failed',
          errorCode: 'vendor-task-failed', meteringId: 'stable-id', meteringRequired: true }] },
    })
    expect(event.snapshot.slots[0]).toMatchObject({ index: 0, status: 'failed' })
    expect(event.snapshot.slots[0]).not.toHaveProperty('errorCode')
    expect(event.snapshot.slots[0]).not.toHaveProperty('meteringId')
    expect(event.snapshot.slots[0]).not.toHaveProperty('meteringRequired')
    expect(event.snapshot.slots[0]).not.toHaveProperty('taskId')
  })

  it('offers GPT Image 2.6 as a reference for other model families and omits it for the GPT Image 2.6 family', () => {
    expect(image2ReferenceChoices('gpt-image-2.5')).toContain('gpt-image-2.6')
    expect(image2ReferenceChoices('nano-banana-2.1')).toContain('gpt-image-2.6')
    expect(image2ReferenceChoices('gpt-image-2.6')).not.toContain('gpt-image-2.6')
    expect(image2ReferenceChoices('gpt-image-2.6')).not.toContain('gpt-image-2.5-sunburst')
  })

  it('uses the same reference choices across the GPT Image 2.6 family', () => {
    for (const primary of ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst'] as const) {
      expect(image2ReferenceChoices(primary)).toEqual(image2ReferenceChoices('gpt-image-2.6'))
    }
  })

  it('publishes the Gateway namespace and Remote method names', () => {
    expect(ctx.image2.typertRemote).toMatchObject({ serviceKey: 'image2', namespace: 'image2' })
    expect(remoteMethods(ctx.image2)).toEqual([
      { method: 'modelStatus', invocation: { kind: 'direct' } },
      { method: 'characterCatalog', invocation: { kind: 'direct' } },
      { method: 'characterReference', invocation: { kind: 'direct' } },
      { method: 'characterGenerate', invocation: { kind: 'direct' } },
      { method: 'generate', invocation: { kind: 'direct' } },
      { method: 'regenerate', invocation: { kind: 'direct' } },
      { method: 'retrySlot', invocation: { kind: 'direct' } },
      { method: 'cancel', invocation: { kind: 'direct' } },
      { method: 'list', invocation: { kind: 'direct' } },
      { method: 'setFavorite', invocation: { kind: 'direct' } },
      { method: 'delete', invocation: { kind: 'direct' } },
      { method: 'listTemplates', invocation: { kind: 'direct' } },
      { method: 'saveTemplate', invocation: { kind: 'direct' } },
      { method: 'renameTemplate', invocation: { kind: 'direct' } },
      { method: 'deleteTemplate', invocation: { kind: 'direct' } },
      { method: 'setTemplateOrder', invocation: { kind: 'direct' } },
      { method: 'detectPanels', invocation: { kind: 'direct' } },
      { method: 'splitPanels', invocation: { kind: 'direct' } },
      { method: 'splitLayers', invocation: { kind: 'direct' } },
    ])
  })

  it('reports no vendor observation while the monitor is absent', () => {
    expect(ctx.image2.modelStatus()).toBeNull()
  })

  it('returns an empty character catalog when no directory is configured', async () => {
    const catalog = await ctx.image2.characterCatalog()
    expect(catalog.ok && catalog.value).toEqual({ costumes: [], standardPoses: [], upperPoses: [] })
    const missing = await ctx.image2.characterReference({ kind: 'costume', id: 'missing' })
    expect(missing.ok).toBe(false)
    if (!missing.ok) expect(missing.error.message).toContain('还没有配置')
  })

  it('returns character images from the kernel without a conversation job', async () => {
    const session = await createLiveSession(ctx, { id: SessionId('character-desk') })
    storedBytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#ffffff' } }).png().toBuffer()
    const generate = vi.spyOn(ctx.imageGeneration, 'generate').mockReturnValue({
      result: Promise.resolve({
        slots: [{
          index: 0, status: 'succeeded', attempt: 1,
          image: {
            attachmentId: AttachmentId(`sha256:${'ab'.repeat(32)}`),
            mediaType: 'image/png', bytes: storedBytes.byteLength, width: 8, height: 8,
          },
        }],
        succeeded: 1, failed: 0, stopped: false, model: 'gpt-image-2.5',
      }),
      cancel() {},
    })
    const result = await ctx.image2.characterGenerate({
      prompt: '一张人物图', aspectRatio: '3:4', variants: 1, images: ['data:image/png;base64,YQ=='],
    })
    expect(generate).toHaveBeenCalledTimes(1)
    const request = generate.mock.calls[0]?.[0]
    expect(request).not.toHaveProperty('model')
    expect(request).toMatchObject({
      prompt: '一张人物图', aspectRatio: '3:4', variants: 1,
      referenceImages: ['data:image/png;base64,YQ=='],
    })
    expect(result.ok && result.value.images[0]).toMatch(/^data:image\/jpeg;base64,/)
    expect(result.ok && result.value.model).toBe('gpt-image-2.5')
    expect(session.snapshotEvents()).toEqual([])
    const history = await ctx.image2.list({})
    expect(history.ok && history.value.items).toEqual([])
  })

  it('refuses a character ratio and count the kernel does not accept', async () => {
    const generate = vi.spyOn(ctx.imageGeneration, 'generate')
    const ratio = await ctx.image2.characterGenerate({
      prompt: '一张人物图', aspectRatio: '2:3' as '1:1', variants: 1, images: [],
    })
    const count = await ctx.image2.characterGenerate({
      prompt: '一张人物图', aspectRatio: '1:1', variants: 3 as 1, images: [],
    })
    expect(ratio.ok).toBe(false)
    expect(count.ok).toBe(false)
    expect(generate).not.toHaveBeenCalled()
  })

  it('returns the mounted monitor observation', async () => {
    class MaintenanceMonitor extends Service {
      constructor(context: Context) { super(context, 'grsaiModelStatus') }
      snapshot(): GrsaiModelStatusSnapshot {
        return Object.freeze({
          sourceUrl: 'https://grsai.example/dashboard', timeZone: 'Asia/Shanghai',
          dailyTimes: Object.freeze(['09:00']), checkedAt: 1_700_000_000_000, unknown: false,
          nextCheckAt: 1_700_000_000_001,
          models: Object.freeze([Object.freeze({
            model: 'gpt-image-2.5-sunburst', status: 'maintenance' as const, message: '维护中，模型正在修复',
          })]),
        })
      }
    }
    await ctx.plugin(MaintenanceMonitor)
    expect(ctx.image2.modelStatus()).toMatchObject({
      checkedAt: 1_700_000_000_000, unknown: false,
      models: [{ model: 'gpt-image-2.5-sunburst', status: 'maintenance', message: '维护中，模型正在修复' }],
    })
  })

  it('returns session-not-found for generate and cancel without a live Session', async () => {
    const sessionId = SessionId('missing')
    await expect(ctx.image2.generate({
      sessionId,
      prompt: '一只猫',
      aspectRatio: '9:16',
      variants: 1,
    })).resolves.toEqual({ ok: false, error: { code: 'session-not-found', sessionId } })
    await expect(ctx.image2.cancel({ sessionId, jobId: '00000000-0000-4000-8000-000000000000' as never }))
      .resolves.toEqual({ ok: false, error: { code: 'session-not-found', sessionId } })
  })

  it.each([false, true])('acknowledges a created job while its images are still generating (references: %s)', async (includeReferenceModels) => {
    const vendor = Promise.withResolvers<undefined>()
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      if (!String(input).endsWith('/generate')) return pngResponse()
      await vendor.promise
      return jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
    }))
    const session = await createLiveSession(ctx, { id: SessionId(`image2-start-${String(includeReferenceModels)}`) })
    const accepted = vi.fn()
    const pending = ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '3:4',
      variants: 4,
      includeReferenceModels,
      returnOnStart: true,
    }).then((result) => { accepted(result); return result })
    try {
      await vi.waitFor(() => {
        expect(session.snapshotEvents().some(event => event.type === 'image2/job-start')).toBe(true)
      })
      await new Promise<void>((resolve) => { setImmediate(resolve) })
      expect(accepted).toHaveBeenCalledOnce()
      const result = await pending
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.value.snapshot.succeeded).toBe(0)
      expect(session.snapshotEvents().some(event => event.type === 'image2/job-end')).toBe(false)

      vendor.resolve(undefined)
      await vi.waitFor(() => {
        const end = session.snapshotEvents().find(event => event.type === 'image2/job-end')
        expect(end?.type).toBe('image2/job-end')
        if (end?.type === 'image2/job-end') expect(end.data.jobId).toBe(result.value.jobId)
      })
    } finally {
      vendor.resolve(undefined)
      await pending
    }
  })

  it('rejects a request before acknowledging when generation cannot start', async () => {
    const session = await createLiveSession(ctx, { id: SessionId('image2-start-refused') })
    await expect(ctx.image2.generate({
      sessionId: session.id, prompt: '', aspectRatio: '1:1', variants: 1, returnOnStart: true,
    })).rejects.toThrow('prompt')
    expect(session.snapshotEvents().some(event => event.type === 'image2/job-start')).toBe(false)
  })

  it('does not start a queued regeneration after profile shutdown begins', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate')
        ? jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
        : pngResponse()))
    const session = await createLiveSession(ctx, { id: SessionId('image2-regenerate-shutdown') })
    const first = await ctx.image2.generate({
      sessionId: session.id, prompt: '一只猫', aspectRatio: '1:1', variants: 1,
    })
    if (!first.ok) throw new Error('initial job failed')
    const generate = vi.spyOn(ctx.imageGeneration, 'generate')
    const reroll = ctx.image2.regenerate({ sessionId: session.id, jobId: first.value.jobId })
    const rejected = expect(reroll).rejects.toBeDefined()
    await ctx.parallel('app-boot/before-shutdown')
    await rejected
    expect(generate).not.toHaveBeenCalled()
  })

  it('reports a flush failure for an image job that just finished', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate')
        ? jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
        : pngResponse()))
    const session = await createLiveSession(ctx, { id: SessionId('image2-completed-shutdown') })
    await ctx.image2.generate({ sessionId: session.id, prompt: '一只猫', aspectRatio: '1:1', variants: 1 })
    const failure = new Error('session flush failed')
    ctx.on('session/flush', () => { throw failure })
    await expect(ctx.parallel('app-boot/before-shutdown')).rejects.toMatchObject({
      errors: [{ errors: [failure] }],
    })
  })

  it('does not fail profile shutdown when image admission is interrupted before a job starts', async () => {
    const entered = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    vi.spyOn(ctx.attachments, 'validateImage').mockImplementation(async () => {
      entered.resolve(undefined)
      await release.promise
    })
    const session = await createLiveSession(ctx, { id: SessionId('image2-admission-shutdown') })
    const pending = ctx.image2.generate({
      sessionId: session.id, prompt: '一只猫', aspectRatio: '1:1', variants: 1,
      images: [{ mediaType: 'image/png', data: 'AQID' }], returnOnStart: true,
    })
    const rejected = expect(pending).rejects.toBeDefined()
    try {
      await entered.promise
      const closing = ctx.parallel('app-boot/before-shutdown')
      release.resolve(undefined)
      await closing
      await rejected
      expect(session.snapshotEvents().some(event => event.type === 'image2/job-start')).toBe(false)
    } finally {
      release.resolve(undefined)
      await rejected
    }
  })

  it('shows an unexpected failure after acknowledgement without losing completed slots', async () => {
    const finished = Promise.withResolvers<ImageGenerationSnapshot>()
    let update: ((snapshot: ImageGenerationSnapshot) => void) | undefined
    const image: ImageAttachmentRef = {
      attachmentId: AttachmentId(`sha256:${'ab'.repeat(32)}`), mediaType: 'image/png',
      bytes: 3, width: 64, height: 64,
    }
    const initial: ImageGenerationSnapshot = {
      slots: [{ index: 0, status: 'generating', attempt: 1 }, { index: 1, status: 'generating', attempt: 1 }],
      succeeded: 0, failed: 0, stopped: false, model: 'gpt-image-2.6',
    }
    vi.spyOn(ctx.imageGeneration, 'generate').mockImplementation((_request, options) => {
      update = options?.onUpdate
      queueMicrotask(() => { update?.(initial) })
      return { result: finished.promise, cancel() {} }
    })
    const session = await createLiveSession(ctx, { id: SessionId('image2-background-failure') })
    try {
      const accepted = await ctx.image2.generate({
        sessionId: session.id, prompt: '两张', aspectRatio: '1:1', variants: 2, returnOnStart: true,
      })
      expect(accepted.ok).toBe(true)
      update?.({
        ...initial,
        slots: [{ index: 0, status: 'succeeded', attempt: 1, image }, initial.slots[1]!],
        succeeded: 1,
      })
      finished.reject(new Error('generation interrupted'))
      await vi.waitFor(() => {
        const end = session.snapshotEvents().find(event => event.type === 'image2/job-end')
        expect(end?.type).toBe('image2/job-end')
        if (end?.type !== 'image2/job-end') return
        expect(end.data.snapshot).toMatchObject({
          succeeded: 1, failed: 1,
          slots: [{ status: 'succeeded', image }, { status: 'failed', error: 'generation interrupted', errorSource: 'local' }],
        })
      })
    } finally {
      finished.reject(new Error('test cleanup'))
    }
  })

  it('waits for an acknowledged job before closing its storage', async () => {
    const vendor = Promise.withResolvers<undefined>()
    const entered = Promise.withResolvers<undefined>()
    const aborted = Promise.withResolvers<undefined>()
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: RequestInit) => {
      if (!String(input).endsWith('/generate')) return pngResponse()
      init?.signal?.addEventListener('abort', () => { aborted.resolve(undefined) }, { once: true })
      entered.resolve(undefined)
      await vendor.promise
      return jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
    }))
    const session = await createLiveSession(ctx, { id: SessionId('image2-background-dispose') })
    const result = await ctx.image2.generate({
      sessionId: session.id, prompt: '一只猫', aspectRatio: '1:1', variants: 1, returnOnStart: true,
    })
    expect(result.ok).toBe(true)
    await entered.promise
    let disposed = false
    const closing = image2Fiber.dispose().then(() => { disposed = true })
    try {
      await aborted.promise
      expect(disposed).toBe(false)
      vendor.resolve(undefined)
      await closing
      expect(session.snapshotEvents().map(event => event.type)).toContain('image2/job-end')
    } finally {
      vendor.resolve(undefined)
      await closing
    }
  })

  it('waits for every reference run if a progress write fails', async () => {
    const runs: PromiseWithResolvers<ImageGenerationSnapshot>[] = []
    vi.spyOn(ctx.imageGeneration, 'generate').mockImplementation(() => {
      const run = Promise.withResolvers<ImageGenerationSnapshot>()
      runs.push(run)
      return { result: run.promise, cancel() {} }
    })
    const session = await createLiveSession(ctx, { id: SessionId('image2-background-progress-failure') })
    const result = await ctx.image2.generate({
      sessionId: session.id, prompt: '一只猫', aspectRatio: '1:1', variants: 1,
      includeReferenceModels: true, returnOnStart: true,
    })
    expect(result.ok).toBe(true)
    expect(runs).toHaveLength(6)
    vi.spyOn(session, 'append').mockImplementationOnce(() => { throw new Error('progress write failed') })
    runs[0]!.reject(new Error('primary run failed'))
    await new Promise<void>((resolve) => { setImmediate(resolve) })

    let disposed = false
    const closing = image2Fiber.dispose().then(() => { disposed = true })
    try {
      if (!result.ok) throw new Error('job was not accepted')
      await expect(ctx.image2.cancel({ sessionId: session.id, jobId: result.value.jobId }))
        .resolves.toEqual({ ok: true, value: { cancelled: true } })
      await new Promise<void>((resolve) => { setImmediate(resolve) })
      expect(disposed).toBe(false)
    } finally {
      for (const run of runs.slice(1)) {
        run.resolve({
          slots: [{ index: 0, status: 'failed', attempt: 1, error: 'test cleanup' }],
          succeeded: 0, failed: 1, stopped: false, model: 'gpt-image-2.5',
        })
      }
      await closing
      await new Promise<void>((resolve) => { setImmediate(resolve) })
    }
    const end = session.snapshotEvents().find(event => event.type === 'image2/job-end')
    expect(end?.type).toBe('image2/job-end')
    if (end?.type === 'image2/job-end') {
      expect(end.data.snapshot.slots).toMatchObject([{ status: 'failed', error: 'primary run failed' }])
      expect(image2JobEventValueOf(end.data).snapshot.referenceModels).toHaveLength(5)
    }
  })

  it('writes start/progress/end events and persists history', async () => {
    const bodies: Record<string, unknown>[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: { body?: string }) => {
      if (!String(input).endsWith('/generate')) return pngResponse()
      bodies.push(JSON.parse(init?.body ?? '{}') as Record<string, unknown>)
      return jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
    }))
    const session = await createLiveSession(ctx, { id: SessionId('image2-live') })
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '9:16',
      variants: 1,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const types = session.snapshotEvents().map(event => event.type)
    expect(types).toContain('image2/job-start')
    expect(types).toContain('image2/job-progress')
    expect(types).toContain('image2/job-end')
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).toMatchObject({ model: 'gpt-image-2.5' })
    const start = session.snapshotEvents().find(event => event.type === 'image2/job-start')
    expect(start?.type === 'image2/job-start' ? start.data.includeReferenceModels : undefined).toBeUndefined()
    const listed = await ctx.image2.list({})
    expect(listed.ok).toBe(true)
    if (!listed.ok) return
    expect(listed.value.items).toHaveLength(1)
    expect(listed.value.items[0]?.jobId).toBe(result.value.jobId)
    expect(listed.value.items[0]?.prompt).toBe('一只猫')
  })

  it('runs the hidden reference models once each beside every primary slot', async () => {
    const bodies: Record<string, unknown>[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: { body?: string }) => {
      if (!String(input).endsWith('/generate')) return pngResponse()
      bodies.push(JSON.parse(init?.body ?? '{}') as Record<string, unknown>)
      return jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
    }))
    const session = await createLiveSession(ctx, { id: SessionId('image2-reference-models') })
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '纸船在海面上',
      generationPrompt: '参考图1中的纸船在海面上',
      aspectRatio: '16:9',
      variants: 2,
      includeReferenceModels: true,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(bodies).toHaveLength(7)
    expect(bodies.every(body => body.prompt === '参考图1中的纸船在海面上' && body.aspectRatio === '16:9')).toBe(true)
    expect(bodies.filter(body => body.model === 'gpt-image-2.5')).toHaveLength(2)
    for (const model of ['gpt-image-2.6', 'nano-banana-fast', 'nano-banana-2-lite', 'nano-banana-2.1', 'nano-banana-3']) {
      expect(bodies.filter(body => body.model === model)).toHaveLength(1)
      const body = bodies.find(candidate => candidate.model === model)
      if (body === undefined) continue
      if (model === 'nano-banana-2.1' || model === 'nano-banana-3') expect(body.imageSize).toBe('2K')
      else if (model === 'gpt-image-2.6') expect(body.imageSize).toBe('1K')
      else expect(body).not.toHaveProperty('imageSize')
      expect(body).not.toHaveProperty('quality')
      expect(body).not.toHaveProperty('background')
    }
    expect(result.value.snapshot.referenceModels?.map(item => item.status)).toEqual(Array(5).fill('succeeded'))
    const start = session.snapshotEvents().find(event => event.type === 'image2/job-start')
    expect(start?.type === 'image2/job-start' ? start.data.snapshot.referenceModelsV5?.map(item => item.status) : undefined)
      .toEqual(Array(5).fill('generating'))
    expect(start?.type === 'image2/job-start' ? start.data.snapshot.referenceModelsV4?.map(item => item.model) : undefined)
      .toEqual(['gpt-image-2.6', 'nano-banana-fast', 'nano-banana-2-lite', 'nano-banana-2.1'])
    expect(start?.type === 'image2/job-start' ? start.data.snapshot.referenceModelsV3 : undefined).toBeUndefined()
    const end = session.snapshotEvents().findLast(event => event.type === 'image2/job-end')
    expect(end?.type === 'image2/job-end' ? end.data.includeReferenceModels : undefined).toBe(true)
    const history = await ctx.image2.list({})
    expect(history.ok && history.value.items[0]?.includeReferenceModels).toBe(true)
    const retry = await ctx.image2.retrySlot({ sessionId: session.id, jobId: result.value.jobId, index: 0 })
    expect(retry.ok).toBe(true)
    const retryEvent = session.snapshotEvents().findLast(event => event.type === 'image2/job-end')
    expect(retryEvent?.type === 'image2/job-end' ? retryEvent.data.includeReferenceModels : undefined).toBe(true)
    expect(retryEvent?.type === 'image2/job-end' ? retryEvent.data.snapshot.referenceModelsV5?.at(-1) : undefined)
      .toMatchObject({ model: 'nano-banana-3', status: 'succeeded' })
  })

  it('keeps active explicit references through regeneration and accepts an empty subset', async () => {
    const models: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: { body?: string }) => {
      if (!String(input).endsWith('/generate')) return pngResponse()
      const body = JSON.parse(init?.body ?? '{}') as { model?: string; replyType?: string }
      models.push(`${body.model ?? ''}:${body.replyType ?? ''}`)
      return jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
    }))
    const session = await createLiveSession(ctx, { id: SessionId('image2-subset') })
    const request = {
      sessionId: session.id, prompt: '海边的灯塔', aspectRatio: '1:1' as const,
      variants: 1 as const, includeReferenceModels: true,
    }
    const subset = ['nano-banana-fast', 'nano-banana-3'] as const
    const first = await ctx.image2.generate({ ...request, referenceModels: ['gpt-image-2', ...subset] })
    expect(first.ok).toBe(true)
    if (!first.ok) return
    expect(models).toEqual(['gpt-image-2.5:async', 'nano-banana-fast:async', 'nano-banana-3:async'])
    const start = session.snapshotEvents().find(event => event.type === 'image2/job-start')
    if (start?.type !== 'image2/job-start') throw new Error('missing image2/job-start')
    expect(start.data.referenceModels).toEqual(['nano-banana-fast'])
    expect(start.data.referenceModelsV2).toEqual(subset)
    expect(start.data.snapshot.referenceModels?.map(item => item.model)).toEqual(['nano-banana-fast'])
    expect(image2JobEventValueOf(start.data).referenceModels).toEqual(subset)
    expect(image2JobEventValueOf(start.data).snapshot.referenceModels?.map(item => item.model)).toEqual(subset)
    const history = await ctx.image2.list({})
    expect(history.ok && history.value.items[0]?.referenceModels).toEqual(subset)
    models.length = 0
    await ctx.image2.regenerate({ sessionId: session.id, jobId: first.value.jobId })
    expect(models).toEqual(['gpt-image-2.5:async', 'nano-banana-fast:async', 'nano-banana-3:async'])
    models.length = 0
    const empty = await ctx.image2.generate({ ...request, referenceModels: [] })
    expect(empty.ok).toBe(true)
    expect(models).toEqual(['gpt-image-2.5:async'])
    expect(empty.ok && empty.value.snapshot.referenceModels).toEqual([])
  })

  it('uses the first primary slot master for every reference-model request', async () => {
    const masters: ImageAttachmentRef[] = [1, 2].map(index => ({
      attachmentId: AttachmentId(`ref-master-${String(index)}`),
      mediaType: 'image/png', bytes: 3, width: 64, height: 64,
    }))
    const bodyList: Record<string, unknown>[] = []
    const bytesById = new Map(masters.map((master, index) => [master.attachmentId, index + 1]))
    vi.spyOn(ctx.attachments, 'readImage').mockImplementation(async requested => ({
      data: new Uint8Array([bytesById.get(requested.attachmentId) ?? 0]),
      ref: requested,
    }))
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: { body?: string }) => {
      if (!String(input).endsWith('/generate')) return pngResponse()
      bodyList.push(JSON.parse(init?.body ?? '{}') as Record<string, unknown>)
      return jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
    }))
    const session = await createLiveSession(ctx, { id: SessionId('image2-reference-slot-master') })
    await ctx.image2.generate({
      sessionId: session.id,
      prompt: '以首张图为主体',
      aspectRatio: '3:4',
      variants: 2,
      includeReferenceModels: true,
      slotMasterCount: 2,
      images: masters,
    })
    const mainBodies = bodyList.filter(body => body.model === 'gpt-image-2.5')
    const refBodies = bodyList.filter(body => body.model !== 'gpt-image-2.5')
    expect(mainBodies.map(body => body.images)).toEqual([
      ['data:image/png;base64,AQ=='],
      ['data:image/png;base64,Ag=='],
    ])
    expect(refBodies).toHaveLength(5)
    expect(refBodies.map(body => body.images)).toEqual(Array(5).fill(['data:image/png;base64,AQ==']))
    expect(bodyList.every(body => body.prompt === '以首张图为主体' && body.aspectRatio === '3:4')).toBe(true)
  })

  it('reports unknown acceptance for a reference model without resubmitting or failing other images', async () => {
    const called: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: { body?: string }) => {
      if (!String(input).endsWith('/generate')) return pngResponse()
      const body = JSON.parse(init?.body ?? '{}') as Record<string, unknown>
      called.push(String(body.model))
      if (body.model === 'nano-banana-fast') return new Response('busy', { status: 503 })
      return jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
    }))
    const session = await createLiveSession(ctx, { id: SessionId('image2-reference-failure') })
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '海边的灯塔',
      aspectRatio: '9:16',
      variants: 1,
      includeReferenceModels: true,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(called.filter(model => model === 'nano-banana-fast')).toHaveLength(1)
    expect(result.value.snapshot.slots[0]?.status).toBe('succeeded')
    expect(result.value.snapshot.referenceModels?.map(item => item.status)).toEqual([
      'succeeded', 'failed', 'succeeded', 'succeeded', 'succeeded',
    ])
    expect(result.value.snapshot.referenceModels?.[1]).toMatchObject({
      model: 'nano-banana-fast', status: 'failed', errorSource: 'vendor',
      error: '图片请求接单结果未知；供应商或代理未能确认接单',
    })
  })

  it('titles a standalone session on job start and never overwrites an existing title', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate')
        ? jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
        : pngResponse()))
    const session = await createLiveSession(ctx, { id: SessionId('image2-titled') })
    await ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '9:16',
      variants: 1,
    })
    const titles = session.snapshotEvents().filter(event => event.type === 'session/title')
    expect(titles).toHaveLength(1)
    const title = titles[0]
    if (title?.type !== 'session/title') return
    const now = new Date()
    const expected = `生成图片-${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
    // The `user` source is what the date title requires, not a label for who typed it:
    // the session-title invariant rejects a citation-free `fallback` title.
    expect(title.data).toMatchObject({ title: expected, messageSeqs: [], source: { kind: 'user' } })

    // A second generation on the same session must not overwrite the first date.
    await ctx.image2.generate({
      sessionId: session.id,
      prompt: '另一张',
      aspectRatio: '1:1',
      variants: 1,
    })
    expect(session.snapshotEvents().filter(event => event.type === 'session/title')).toHaveLength(1)
  })

  it('leaves an existing title in place when the session is already named', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate')
        ? jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
        : pngResponse()))
    const session = await createLiveSession(ctx, { id: SessionId('image2-named') })
    session.append('session/title', { title: '一只猫', messageSeqs: [], source: { kind: 'user' } })
    await ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '9:16',
      variants: 1,
    })
    const title = session.snapshotEvents().findLast(event => event.type === 'session/title')
    expect(title?.type === 'session/title' ? title.data.title : undefined).toBe('一只猫')
  })

  it('soft-cancels an unstarted extra slot while the first vendor call is in flight', async () => {
    let releaseGenerate: (() => void) | undefined
    const gate = new Promise<void>((resolve) => { releaseGenerate = resolve })
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      if (String(input).endsWith('/generate')) {
        await gate
        return jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
      }
      return pngResponse()
    }))
    const session = await createLiveSession(ctx, { id: SessionId('image2-cancel') })
    const pending = ctx.image2.generate({
      sessionId: session.id,
      prompt: '两张',
      aspectRatio: '1:1',
      variants: 2,
    })
    await vi.waitFor(() => {
      expect(session.snapshotEvents().some(event => event.type === 'image2/job-start')).toBe(true)
    })
    const start = session.snapshotEvents().find(event => event.type === 'image2/job-start')
    expect(start?.type).toBe('image2/job-start')
    if (start?.type !== 'image2/job-start') return
    const cancelled = await ctx.image2.cancel({ sessionId: session.id, jobId: start.data.jobId })
    expect(cancelled).toEqual({ ok: true, value: { cancelled: true } })
    releaseGenerate?.()
    const result = await pending
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.snapshot.stopped).toBe(true)
    expect(result.value.snapshot.succeeded + result.value.snapshot.failed).toBe(2)
  })

  it('retries one settled slot in place, keeping the job identity and history row', async () => {
    let generateCalls = 0
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      if (!String(input).endsWith('/generate')) return pngResponse()
      generateCalls += 1
      // Three attempts per slot: the first two slots exhaust theirs, the retry
      // run then draws the first success.
      return generateCalls <= 6
        ? new Response('unauthorized', { status: 401 })
        : jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
    }))
    const session = await createLiveSession(ctx, { id: SessionId('image2-retry') })
    const generated = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '重试',
      aspectRatio: '9:16',
      variants: 2,
    })
    expect(generated.ok).toBe(true)
    if (!generated.ok) return
    expect(generated.value.snapshot.failed).toBe(2)
    const retried = await ctx.image2.retrySlot({
      sessionId: session.id,
      jobId: generated.value.jobId,
      index: 1,
    })
    expect(retried.ok).toBe(true)
    if (!retried.ok) return
    expect(retried.value.jobId).toBe(generated.value.jobId)
    expect(retried.value.snapshot.slots.map(slot => slot.status)).toEqual(['failed', 'succeeded'])
    expect(retried.value.snapshot.slots[1]?.index).toBe(1)
    expect(retried.value.snapshot.slots[1]?.image).toBeDefined()
    expect(retried.value.snapshot).toMatchObject({ succeeded: 1, failed: 1 })
    // One card, not two: the retry folds into the job that already opened.
    const types = session.snapshotEvents().map(event => event.type)
    expect(types.filter(type => type === 'image2/job-start')).toHaveLength(1)
    expect(types.at(-1)).toBe('image2/job-end')
    const listed = await ctx.image2.list({})
    expect(listed.ok && listed.value.items[0]?.snapshot.slots[1]?.status).toBe('succeeded')
  })

  it('collects a previously timed-out task on retry and never sends a new generate request', async () => {
    const session = await createLiveSession(ctx, { id: SessionId('image2-retry-existing-task') })
    const row = image2HistoryItemSchema.parse({
      jobId: '00000000-0000-4000-8000-000000000099', createdAt: 99,
      sessionId: session.id, prompt: '猫', generationPrompt: '猫',
      model: { model: 'gpt-image-2.5', quality: 'standard' }, aspectRatio: '1:1', variants: 1,
      snapshot: { slots: [{ index: 0, status: 'failed', attempt: 1, taskId: 'old-task', errorCode: 'deadline-exceeded' }],
        succeeded: 0, failed: 1, stopped: false, model: 'gpt-image-2.5' }, references: [], favorite: false,
    })
    const history = ctx.storageDomain.get('image2_history')
    if (history === undefined) throw new Error('Image2 history is unavailable')
    await history.table('jobs').put(row.jobId, row)
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/result')) return jsonResponse({ status: 'succeeded', results: [{ url: 'https://cdn.example/recovered.png' }] })
      return pngResponse()
    })
    vi.stubGlobal('fetch', fetchMock)
    const result = await ctx.image2.retrySlot({ sessionId: session.id, jobId: row.jobId, index: 0 })
    expect(result.ok && result.value.snapshot.slots[0]?.status).toBe('succeeded')
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/generate'))).toBe(false)
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('id=old-task'))).toBe(true)
  })

  it('refuses to resubmit a task whose acceptance could not be confirmed', async () => {
    const session = await createLiveSession(ctx, { id: SessionId('image2-unknown-acceptance') })
    const row = image2HistoryItemSchema.parse({
      jobId: '00000000-0000-4000-8000-000000000098', createdAt: 98,
      sessionId: session.id, prompt: '猫', generationPrompt: '猫',
      model: { model: 'gpt-image-2.5', quality: 'standard' }, aspectRatio: '1:1', variants: 1,
      snapshot: { slots: [{ index: 0, status: 'failed', attempt: 1, errorCode: 'submission-outcome-unknown' }],
        succeeded: 0, failed: 1, stopped: false, model: 'gpt-image-2.5' }, references: [], favorite: false,
    })
    const history = ctx.storageDomain.get('image2_history')
    if (history === undefined) throw new Error('Image2 history is unavailable')
    await history.table('jobs').put(row.jobId, row)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(ctx.image2.retrySlot({ sessionId: session.id, jobId: row.jobId, index: 0 })).rejects.toThrow('接单结果未知')
    await expect(ctx.image2.regenerate({ sessionId: session.id, jobId: row.jobId })).rejects.toThrow('尚未确认')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('retries one slot on an overriding model (a downgrade retry), tagging only that slot', async () => {
    let generateCalls = 0
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: RequestInit) => {
      if (!String(input).endsWith('/generate')) return pngResponse()
      generateCalls += 1
      if (generateCalls <= 3) return new Response('blocked', { status: 400 })
      const body = JSON.parse((init?.body as string) ?? '{}') as { model?: string }
      expect(body.model).toBe('gpt-image-2.5')
      return jsonResponse({ results: [{ url: 'https://cdn.example/downgraded.png' }] })
    }))
    const session = await createLiveSession(ctx, { id: SessionId('image2-downgrade') })
    const generated = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '降级',
      aspectRatio: '9:16',
      variants: 1,
      model: { model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '2K', effort: 'high' },
    })
    expect(generated.ok).toBe(true)
    if (!generated.ok) return
    expect(generated.value.snapshot.failed).toBe(1)
    expect(generated.value.snapshot.model).toBe('gpt-image-2.5-sunburst')

    const retried = await ctx.image2.retrySlot({
      sessionId: session.id,
      jobId: generated.value.jobId,
      index: 0,
      model: { model: 'gpt-image-2.5', quality: 'standard' },
    })
    expect(retried.ok).toBe(true)
    if (!retried.ok) return
    // The job's own model/size identity never changes from a single-slot retry.
    expect(retried.value.snapshot.model).toBe('gpt-image-2.5-sunburst')
    expect(retried.value.snapshot.imageSize).toBe('2K')
    // Only the retried slot carries the override it actually ran on.
    expect(retried.value.snapshot.slots[0]?.status).toBe('succeeded')
    expect(retried.value.snapshot.slots[0]?.model).toEqual({ model: 'gpt-image-2.5', quality: 'standard' })
    const listed = await ctx.image2.list({})
    expect(listed.ok && listed.value.items[0]?.snapshot.slots[0]?.model).toEqual({
      model: 'gpt-image-2.5', quality: 'standard',
    })
  })

  it('rejects a retry model override outside the legal model/quality routes', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate')
        ? jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
        : pngResponse()))
    const session = await createLiveSession(ctx, { id: SessionId('image2-downgrade-invalid') })
    const generated = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '非法降级',
      aspectRatio: '1:1',
      variants: 1,
    })
    expect(generated.ok).toBe(true)
    if (!generated.ok) return
    // gpt-image-2.5 has no HD tier in its capability table.
    await expect(ctx.image2.retrySlot({
      sessionId: session.id,
      jobId: generated.value.jobId,
      index: 0,
      model: { model: 'gpt-image-2.5', quality: 'hd', size: '2K' } as never,
    })).rejects.toThrow('model must be a supported model/quality pair')
  })

  it('rejects a retry addressed at an unknown session, job, or slot', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate')
        ? jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
        : pngResponse()))
    const absent = SessionId('missing')
    const strayJob = '00000000-0000-4000-8000-000000000000' as never
    await expect(ctx.image2.retrySlot({ sessionId: absent, jobId: strayJob, index: 0 }))
      .resolves.toEqual({ ok: false, error: { code: 'session-not-found', sessionId: absent } })
    const session = await createLiveSession(ctx, { id: SessionId('image2-retry-miss') })
    await expect(ctx.image2.retrySlot({ sessionId: session.id, jobId: strayJob, index: 0 }))
      .resolves.toMatchObject({ ok: false, error: { code: 'job-not-found' } })
    const generated = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '越界',
      aspectRatio: '1:1',
      variants: 1,
      images: [{ mediaType: 'image/png', data: 'AQID' }],
    })
    expect(generated.ok).toBe(true)
    if (!generated.ok) return
    await expect(ctx.image2.retrySlot({
      sessionId: session.id, jobId: generated.value.jobId, index: 5,
    })).resolves.toEqual({
      ok: false,
      error: { code: 'slot-not-found', jobId: generated.value.jobId, index: 5 },
    })
    // A re-roll of a settled slot carries the job's admitted references along.
    const rerolled = await ctx.image2.retrySlot({
      sessionId: session.id, jobId: generated.value.jobId, index: 0,
    })
    expect(rerolled.ok && rerolled.value.snapshot.slots[0]?.status).toBe('succeeded')
  })

  it('favorites and deletes history rows', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate')
        ? jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
        : pngResponse()))
    const session = await createLiveSession(ctx, { id: SessionId('image2-history') })
    const generated = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '收藏',
      aspectRatio: '9:16',
      variants: 1,
    })
    expect(generated.ok).toBe(true)
    if (!generated.ok) return
    const fav = await ctx.image2.setFavorite({ jobId: generated.value.jobId, favorite: true })
    expect(fav.ok).toBe(true)
    if (!fav.ok) return
    expect(fav.value.favorite).toBe(true)
    const missing = await ctx.image2.setFavorite({
      jobId: '00000000-0000-4000-8000-000000000000' as never,
      favorite: true,
    })
    expect(missing).toMatchObject({ ok: false, error: { code: 'job-not-found' } })
    const deleted = await ctx.image2.delete({ jobId: generated.value.jobId })
    expect(deleted).toEqual({ ok: true, value: { absent: true } })
    const listed = await ctx.image2.list({})
    expect(listed.ok && listed.value.items).toEqual([])
  })

  it('returns cancelled false when no live job matches', async () => {
    const session = await createLiveSession(ctx, { id: SessionId('image2-idle-cancel') })
    await expect(ctx.image2.cancel({
      sessionId: session.id,
      jobId: '00000000-0000-4000-8000-000000000000' as never,
    })).resolves.toEqual({ ok: true, value: { cancelled: false } })
  })

  it('fails loud when the vendor key is missing', async () => {
    Reflect.deleteProperty(process.env, API_KEY_ENV)
    const session = await createLiveSession(ctx, { id: SessionId('image2-nokey') })
    await expect(ctx.image2.generate({
      sessionId: session.id,
      prompt: '密钥',
      aspectRatio: '9:16',
      variants: 1,
    })).rejects.toThrow(API_KEY_ENV)
    expect(session.snapshotEvents().some(event => event.type.startsWith('image2/job-'))).toBe(false)
  })

  it('admits mixed reference uploads and attachment refs, and rejects more than six', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate')
        ? jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
        : pngResponse()))
    const session = await createLiveSession(ctx, { id: SessionId('image2-refs') })
    const admitted: ImageAttachmentRef = {
      attachmentId: AttachmentId(`sha256:${'cd'.repeat(32)}`),
      mediaType: 'image/png',
      bytes: 3,
      width: 64,
      height: 64,
      name: 'ref.png',
    }
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '参考',
      aspectRatio: '9:16',
      variants: 1,
      images: [
        admitted,
        { mediaType: 'image/png', data: 'AQID', name: 'upload.png' },
      ],
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const listed = await ctx.image2.list({})
    expect(listed.ok && listed.value.items[0]?.references).toHaveLength(2)
    const refsOnly = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '仅引用',
      aspectRatio: '1:1',
      variants: 1,
      images: [admitted],
    })
    expect(refsOnly.ok).toBe(true)
    vi.spyOn(ctx.attachments, 'saveImages').mockResolvedValueOnce([])
    const hole = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '空洞准入',
      aspectRatio: '1:1',
      variants: 1,
      images: [{ mediaType: 'image/png', data: 'AQID' }],
    })
    expect(hole.ok).toBe(true)
    await expect(ctx.image2.generate({
      sessionId: session.id,
      prompt: '过多',
      aspectRatio: '1:1',
      variants: 1,
      images: Array.from({ length: 7 }, () => admitted),
    })).rejects.toThrow(/at most 6/u)
    await expect(ctx.image2.generate({
      sessionId: session.id,
      prompt: '母版过多',
      aspectRatio: '3:4',
      variants: 4,
      slotMasterCount: 4,
      images: Array.from({ length: 10 }, () => admitted),
    })).rejects.toThrow(/at most 9/u)
    await expect(ctx.image2.generate({
      sessionId: session.id,
      prompt: '母版过少',
      aspectRatio: '3:4',
      variants: 4,
      slotMasterCount: 4,
      images: [admitted, admitted],
    })).rejects.toThrow(/slotMasterCount 4 needs at least that many images/u)
    await expect(ctx.image2.generate({
      sessionId: session.id,
      prompt: '母版缺图',
      aspectRatio: '3:4',
      variants: 4,
      slotMasterCount: 4,
    })).rejects.toThrow(/slotMasterCount 4 needs at least that many images/u)
    await expect(ctx.image2.generate({
      sessionId: session.id,
      prompt: '张数不符',
      aspectRatio: '3:4',
      variants: 2,
      slotMasterCount: 4,
      images: [admitted, admitted],
    })).rejects.toThrow(/slotMasterCount must equal variants/u)
  })

  it('maps leading masters onto one vendor list per slot and retries that slot master', async () => {
    const terminal: ImageGenerationSnapshot = {
      slots: [
        { index: 0, status: 'succeeded', attempt: 1 },
        { index: 1, status: 'failed', attempt: 1, error: 'hole' },
        { index: 2, status: 'succeeded', attempt: 1 },
        { index: 3, status: 'succeeded', attempt: 1 },
      ],
      succeeded: 3,
      failed: 1,
      stopped: false,
      model: 'gpt-image-2.6',
    }
    const retried: ImageGenerationSnapshot = {
      slots: [{ index: 0, status: 'succeeded', attempt: 1 }],
      succeeded: 1,
      failed: 0,
      stopped: false,
      model: 'gpt-image-2.6',
    }
    const spy = vi.spyOn(ctx.imageGeneration, 'generate')
    spy.mockReturnValueOnce({
      result: Promise.resolve(terminal),
      cancel() {},
    })
    spy.mockReturnValueOnce({
      result: Promise.resolve(retried),
      cancel() {},
    })
    const session = await createLiveSession(ctx, { id: SessionId('image2-slot-masters') })
    const masters = Array.from({ length: 4 }, (_, index) => ({
      attachmentId: AttachmentId(`sha256:${'aa'.repeat(31)}${String(index)}`),
      mediaType: 'image/png' as const,
      bytes: 3,
      width: 64,
      height: 64,
      name: `master-${String(index)}.png`,
    }))
    const product = {
      attachmentId: AttachmentId(`sha256:${'bb'.repeat(32)}`),
      mediaType: 'image/png' as const,
      bytes: 3,
      width: 64,
      height: 64,
      name: 'product.png',
    }
    const generated = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '四摆',
      aspectRatio: '3:4',
      variants: 4,
      slotMasterCount: 4,
      images: [...masters, product],
    })
    expect(generated.ok).toBe(true)
    const first = spy.mock.calls[0]?.[0] as {
      slotReferenceImages?: readonly (readonly ImageAttachmentRef[])[]
      referenceImages?: readonly ImageAttachmentRef[]
    }
    expect(first.referenceImages).toBeUndefined()
    expect(first.slotReferenceImages).toEqual([
      [masters[0], product],
      [masters[1], product],
      [masters[2], product],
      [masters[3], product],
    ])
    if (!generated.ok) return
    const listed = await ctx.image2.list({})
    expect(listed.ok && listed.value.items[0]?.slotMasterCount).toBe(4)
    await ctx.image2.retrySlot({
      sessionId: session.id,
      jobId: generated.value.jobId,
      index: 1,
    })
    const second = spy.mock.calls[1]?.[0] as {
      variants: number
      referenceImages?: readonly ImageAttachmentRef[]
      slotReferenceImages?: unknown
    }
    expect(second.variants).toBe(1)
    expect(second.slotReferenceImages).toBeUndefined()
    expect(second.referenceImages).toEqual([masters[1], product])
    spy.mockReturnValueOnce({
      result: Promise.resolve(terminal),
      cancel() {},
    })
    await ctx.image2.regenerate({ sessionId: session.id, jobId: generated.value.jobId })
    const reroll = spy.mock.calls[2]?.[0] as {
      slotReferenceImages?: readonly (readonly ImageAttachmentRef[])[]
    }
    expect(reroll.slotReferenceImages).toEqual(first.slotReferenceImages)
  })

  it('edits each source image in its own slot when variants is 1', async () => {
    const settled = (count: number): ImageGenerationSnapshot => ({
      slots: Array.from({ length: count }, (_, index) => ({ index, status: 'succeeded' as const, attempt: 1 })),
      succeeded: count,
      failed: 0,
      stopped: false,
      model: 'gpt-image-2.6',
    })
    const spy = vi.spyOn(ctx.imageGeneration, 'generate')
    spy.mockReturnValueOnce({ result: Promise.resolve(settled(3)), cancel() {} })
    spy.mockReturnValueOnce({ result: Promise.resolve(settled(1)), cancel() {} })
    spy.mockReturnValueOnce({ result: Promise.resolve(settled(3)), cancel() {} })
    const session = await createLiveSession(ctx, { id: SessionId('image2-each-image') })
    const sources = Array.from({ length: 3 }, (_, index) => ({
      attachmentId: AttachmentId(`sha256:${'cc'.repeat(31)}${String(index)}`),
      mediaType: 'image/png' as const,
      bytes: 3,
      width: 64,
      height: 64,
    }))
    const generated = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '换不同的背景',
      aspectRatio: '9:16',
      variants: 1,
      images: sources,
    })
    expect(generated.ok).toBe(true)
    if (!generated.ok) return
    expect(spy).toHaveBeenCalledTimes(1)
    const first = spy.mock.calls[0]?.[0] as {
      variants: number
      slotReferenceImages?: readonly (readonly ImageAttachmentRef[])[]
      referenceImages?: readonly ImageAttachmentRef[]
    }
    expect(first.variants).toBe(3)
    expect(first.referenceImages).toBeUndefined()
    expect(first.slotReferenceImages).toEqual(sources.map(source => [source]))
    const starts = session.snapshotEvents().filter(event => event.type === 'image2/job-start')
    expect(starts).toHaveLength(1)
    const start = starts[0]
    expect(start?.type === 'image2/job-start' ? [start.data.variants, start.data.eachImage] : undefined).toEqual([3, true])
    const listed = await ctx.image2.list({})
    expect(listed.ok && listed.value.items.map(item => [item.variants, item.eachImage, item.slotMasterCount]))
      .toEqual([[3, true, undefined]])
    await ctx.image2.retrySlot({ sessionId: session.id, jobId: generated.value.jobId, index: 2 })
    const retry = spy.mock.calls[1]?.[0] as { variants: number; referenceImages?: readonly ImageAttachmentRef[] }
    expect(retry.variants).toBe(1)
    expect(retry.referenceImages).toEqual([sources[2]])
    await ctx.image2.regenerate({ sessionId: session.id, jobId: generated.value.jobId })
    const reroll = spy.mock.calls[2]?.[0] as { slotReferenceImages?: readonly (readonly ImageAttachmentRef[])[] }
    expect(reroll.slotReferenceImages).toEqual(first.slotReferenceImages)
  })

  it('keeps a chosen image count when an ordinary edit would otherwise replace it with the source count', async () => {
    const spy = vi.spyOn(ctx.imageGeneration, 'generate')
    spy.mockImplementation(request => ({
      result: Promise.resolve({
        slots: Array.from({ length: request.variants }, (_, index) => ({ index, status: 'succeeded' as const, attempt: 1 })),
        succeeded: request.variants,
        failed: 0,
        stopped: false,
        model: 'gpt-image-2.6',
      }),
      cancel() {},
    }))
    const session = await createLiveSession(ctx, { id: SessionId('image2-honor-variants') })
    const sources = Array.from({ length: 2 }, (_, index) => ({
      attachmentId: AttachmentId(`sha256:${'ef'.repeat(31)}${String(index)}`),
      mediaType: 'image/png' as const,
      bytes: 3,
      width: 64,
      height: 64,
    }))
    const chosen = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '换不同的背景',
      aspectRatio: '3:4',
      variants: 4,
      images: sources,
    })
    expect(chosen.ok).toBe(true)
    const joint = spy.mock.calls[0]?.[0] as {
      variants: number
      referenceImages?: readonly ImageAttachmentRef[]
      slotReferenceImages?: unknown
    }
    expect(joint.variants).toBe(4)
    expect(joint.referenceImages).toEqual(sources)
    expect(joint.slotReferenceImages).toBeUndefined()
    const start = session.snapshotEvents().find(event => event.type === 'image2/job-start')
    expect(start?.type === 'image2/job-start' ? [start.data.variants, start.data.eachImage] : undefined).toEqual([4, undefined])
    spy.mockClear()
    const matched = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '换不同的背景',
      aspectRatio: '3:4',
      variants: 2,
      images: sources,
    })
    expect(matched.ok).toBe(true)
    const each = spy.mock.calls[0]?.[0] as {
      variants: number
      slotReferenceImages?: readonly (readonly ImageAttachmentRef[])[]
    }
    expect(each.variants).toBe(2)
    expect(each.slotReferenceImages).toEqual(sources.map(source => [source]))
  })

  it('keeps an explicit poster of several images as one shared reference', async () => {
    const spy = vi.spyOn(ctx.imageGeneration, 'generate')
    spy.mockReturnValueOnce({
      result: Promise.resolve({
        slots: [{ index: 0, status: 'succeeded', attempt: 1 }],
        succeeded: 1,
        failed: 0,
        stopped: false,
        model: 'gpt-image-2.6',
      }),
      cancel() {},
    })
    const session = await createLiveSession(ctx, { id: SessionId('image2-joint-poster') })
    const sources = Array.from({ length: 3 }, (_, index) => ({
      attachmentId: AttachmentId(`sha256:${'dd'.repeat(31)}${String(index)}`),
      mediaType: 'image/png' as const,
      bytes: 3,
      width: 64,
      height: 64,
    }))
    const generated = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '把这三个商品放进同一张海报，三个商品都要保留，背景为纯白色。',
      aspectRatio: '1:1',
      variants: 1,
      images: sources,
    })
    expect(generated.ok).toBe(true)
    const call = spy.mock.calls[0]?.[0] as { variants: number; referenceImages?: readonly ImageAttachmentRef[] }
    expect(call.variants).toBe(1)
    expect(call.referenceImages).toEqual(sources)
    const listed = await ctx.image2.list({})
    expect(listed.ok && listed.value.items[0]?.eachImage).toBeUndefined()
  })

  it('reads a saved template or a trimmed compile like typed words, and keeps built-ins and cross-image edits joint', async () => {
    const spy = vi.spyOn(ctx.imageGeneration, 'generate')
    spy.mockImplementation(request => ({
      result: Promise.resolve({
        slots: Array.from({ length: request.variants }, (_, index) => ({ index, status: 'succeeded' as const, attempt: 1 })),
        succeeded: request.variants,
        failed: 0,
        stopped: false,
        model: 'gpt-image-2.6',
      }),
      cancel() {},
    }))
    const session = await createLiveSession(ctx, { id: SessionId('image2-each-locks') })
    const sources = Array.from({ length: 2 }, (_, index) => ({
      attachmentId: AttachmentId(`sha256:${'ab'.repeat(31)}${String(index)}`),
      mediaType: 'image/png' as const,
      bytes: 3,
      width: 64,
      height: 64,
    }))
    const send = async (extra: Partial<Parameters<typeof ctx.image2.generate>[0]>) => {
      spy.mockClear()
      const result = await ctx.image2.generate({
        sessionId: session.id, prompt: '换不同的背景', aspectRatio: '1:1', variants: 1, images: sources, ...extra,
      })
      expect(result.ok).toBe(true)
      const call = spy.mock.calls[0]?.[0]
      return call?.slotReferenceImages === undefined ? 'joint' : 'each'
    }
    expect(await send({ inspiration: { id: 'saved-1', origin: 'saved', name: '我的背景' } })).toBe('each')
    expect(await send({ prompt: '换不同的背景\n', generationPrompt: '换不同的背景' })).toBe('each')
    expect(await send({ inspiration: { id: 'tpl-ecommerce', origin: 'builtin', name: '电商详情页' } })).toBe('joint')
    expect(await send({ prompt: '把图1的衣服换到图2的模特身上' })).toBe('joint')
  })

  it('refuses an ambiguous use of several images before any job or vendor call', async () => {
    const spy = vi.spyOn(ctx.imageGeneration, 'generate')
    const session = await createLiveSession(ctx, { id: SessionId('image2-ambiguous') })
    const sources = Array.from({ length: 2 }, (_, index) => ({
      attachmentId: AttachmentId(`sha256:${'ee'.repeat(31)}${String(index)}`),
      mediaType: 'image/png' as const,
      bytes: 3,
      width: 64,
      height: 64,
    }))
    await expect(ctx.image2.generate({
      sessionId: session.id,
      prompt: '分别出两版',
      aspectRatio: '1:1',
      variants: 2,
      images: sources,
    })).rejects.toThrow(IMAGE_REFERENCE_CLARIFY_USER_MESSAGE)
    await expect(ctx.image2.generate({
      sessionId: session.id,
      prompt: '换不同的背景',
      aspectRatio: '1:1',
      variants: 2,
      images: sources,
      includeReferenceModels: true,
    })).rejects.toThrow(IMAGE_REFERENCE_MODELS_USER_MESSAGE)
    expect(spy).not.toHaveBeenCalled()
    expect(session.snapshotEvents().some(event => event.type === 'image2/job-start')).toBe(false)
  })

  it('image2SlotReferences prepends the slot master and keeps product photos', () => {
    const masters = [
      { attachmentId: AttachmentId('sha256:m0'), mediaType: 'image/png', bytes: 1, width: 1, height: 1 },
      { attachmentId: AttachmentId('sha256:m1'), mediaType: 'image/png', bytes: 1, width: 1, height: 1 },
    ] as const
    const product = {
      attachmentId: AttachmentId('sha256:p0'), mediaType: 'image/png' as const, bytes: 1, width: 1, height: 1,
    }
    const refs = [...masters, product]
    expect(image2SlotReferences(refs, undefined, 0)).toBe(refs)
    expect(image2SlotReferences(refs, 2, 1)).toEqual([masters[1], product])
    expect(() => image2SlotReferences(refs, 2, 5)).toThrow(/slot 5 has no master/u)
  })

  it('records start from the terminal snapshot when the kernel never calls onUpdate', async () => {
    const terminal: ImageGenerationSnapshot = {
      slots: [{ index: 0, status: 'succeeded', attempt: 1 }],
      succeeded: 1,
      failed: 0,
      stopped: false,
      model: 'gpt-image-2.6',
    }
    vi.spyOn(ctx.imageGeneration, 'generate').mockReturnValue({
      result: Promise.resolve(terminal),
      cancel() {},
    })
    const session = await createLiveSession(ctx, { id: SessionId('image2-silent-kernel') })
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '静默',
      aspectRatio: '1:1',
      variants: 1,
    })
    expect(result.ok).toBe(true)
    expect(session.snapshotEvents().map(event => event.type)).toEqual(
      ['image2/job-start', 'session/title', 'image2/job-end'],
    )
  })

  it('copies slot errors into the checkpoint and keeps a same-value favorite as a no-op', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate')
        ? new Response('unauthorized', { status: 401 })
        : pngResponse()))
    const session = await createLiveSession(ctx, { id: SessionId('image2-fail-slot') })
    const generated = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '失败',
      aspectRatio: '9:16',
      variants: 1,
    })
    expect(generated.ok).toBe(true)
    if (!generated.ok) return
    expect(generated.value.snapshot.slots[0]?.error).toContain('401')
    const first = await ctx.image2.setFavorite({ jobId: generated.value.jobId, favorite: true })
    const again = await ctx.image2.setFavorite({ jobId: generated.value.jobId, favorite: true })
    expect(first).toEqual(again)
  })

  it('orders same-timestamp history by job id and serializes overlapping mutations', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate')
        ? jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
        : pngResponse()))
    vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000)
    const session = await createLiveSession(ctx, { id: SessionId('image2-sort') })
    const first = await ctx.image2.generate({
      sessionId: session.id, prompt: '甲', aspectRatio: '1:1', variants: 1,
    })
    const second = await ctx.image2.generate({
      sessionId: session.id, prompt: '乙', aspectRatio: '1:1', variants: 1,
    })
    expect(first.ok && second.ok).toBe(true)
    if (!first.ok || !second.ok) return
    const listed = await ctx.image2.list({})
    expect(listed.ok && listed.value.items.map(item => item.jobId)).toEqual(
      [first.value.jobId, second.value.jobId].sort((left, right) => left.localeCompare(right)),
    )
    const [earlier, later] = await Promise.all([
      ctx.image2.setFavorite({ jobId: first.value.jobId, favorite: true }),
      ctx.image2.setFavorite({ jobId: first.value.jobId, favorite: false }),
    ])
    expect(earlier.ok && later.ok).toBe(true)
    const after = await ctx.image2.setFavorite({ jobId: first.value.jobId, favorite: true })
    expect(after.ok && after.value.favorite).toBe(true)
    // The history table is the service's private durable handle; a failing
    // write has to be forced on that object itself.
    const table = Reflect.get(ctx.image2, 'table') as KvTable<Image2JobId, Image2HistoryItem>
    vi.spyOn(table, 'put').mockRejectedValueOnce(new Error('disk'))
    await expect(ctx.image2.setFavorite({ jobId: first.value.jobId, favorite: false })).rejects.toThrow('disk')
  })

  it('rejects history mutations after dispose and list before init', async () => {
    const orphan = new Image2ModeService(new Context())
    expect(() => { void orphan.list({}) }).toThrow(/durable domain is not initialized/u)
    const isolated = await mount()
    contexts.pop()
    const session = await createLiveSession(isolated, { id: SessionId('image2-dispose') })
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate')
        ? jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
        : pngResponse()))
    const generated = await isolated.image2.generate({
      sessionId: session.id, prompt: 'dispose', aspectRatio: '1:1', variants: 1,
    })
    expect(generated.ok).toBe(true)
    if (!generated.ok) return
    const service = isolated.image2
    await isolated.fiber.dispose()
    await expect(service.setFavorite({ jobId: generated.value.jobId, favorite: true }))
      .rejects.toThrow(/disposing/u)
    if (root !== undefined) await rm(root, { recursive: true, force: true })
    root = undefined
  })

  it('parses a history row including an optional attachment name', () => {
    const parsed = image2HistoryItemSchema.parse({
      jobId: '00000000-0000-4000-8000-000000000001',
      createdAt: 1,
      sessionId: 'session-1',
      prompt: 'schema',
      generationPrompt: 'schema',
      model: { model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K' },
      aspectRatio: '9:16',
      variants: 2,
      snapshot: {
        slots: [{
          index: 0, status: 'succeeded', attempt: 1,
          image: {
            attachmentId: 'sha256:ab', mediaType: 'image/png', bytes: 3, width: 1, height: 1, name: 'out.png',
          },
        }],
        succeeded: 1, failed: 0, stopped: false, model: 'gpt-image-2.5-sunburst', imageSize: '4K',
      },
      references: [],
      favorite: false,
    })
    expect(parsed.snapshot.slots[0]?.image?.name).toBe('out.png')
    expect(parsed.snapshot.imageSize).toBe('4K')
    expect(parsed.model).toEqual({ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K' })
    expect(parsed.includeReferenceModels).toBeUndefined()
  })

  it('parses a history row carrying the optional background and effort axes', () => {
    const parsed = image2HistoryItemSchema.parse({
      jobId: '00000000-0000-4000-8000-000000000002',
      createdAt: 2,
      sessionId: 'session-1',
      prompt: 'schema',
      generationPrompt: 'schema',
      model: { model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', background: 'transparent', effort: 'high' },
      aspectRatio: '9:16',
      variants: 1,
      snapshot: {
        slots: [{ index: 0, status: 'succeeded', attempt: 1 }],
        succeeded: 1, failed: 0, stopped: false, model: 'gpt-image-2.5-sunburst', imageSize: '4K',
      },
      references: [],
      favorite: false,
    })
    expect(parsed.model).toEqual({
      model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', background: 'transparent', effort: 'high',
    })
  })
})

describe('Image2 model routing', () => {
  const ROUTES = [
    [{ model: 'gpt-image-2.5', quality: 'standard' }, 'gpt-image-2.5', undefined, undefined],
    [{ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '2K' }, 'gpt-image-2.5-sunburst', '2K', undefined],
    [{ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K' }, 'gpt-image-2.5-sunburst', '4K', undefined],
    [{ model: 'gpt-image-2.6', quality: 'hd', size: '1K' }, 'gpt-image-2.6', '1K', undefined],
    [{ model: 'gpt-image-2.6-sunburst', quality: 'hd', size: '2K' }, 'gpt-image-2.6-sunburst', '2K', undefined],
    [{ model: 'gpt-image-2.6-sunburst', quality: 'hd', size: '4K' }, 'gpt-image-2.6-sunburst', '4K', undefined],
    [{ model: 'nano-banana-2.1', quality: 'hd', size: '2K' }, 'nano-banana-2.1', '2K', undefined],
    [{ model: 'nano-banana-2.1', quality: 'hd', size: '4K' }, 'nano-banana-2.1', '4K', undefined],
    [{ model: 'nano-banana-3', quality: 'hd', size: '2K' }, 'nano-banana-3', '2K', undefined],
    [{ model: 'nano-banana-3', quality: 'hd', size: '4K' }, 'nano-banana-3', '4K', undefined],
  ] as const

  it('maps every legal selection onto its vendor model and size', () => {
    for (const [selection, model, imageSize, quality] of ROUTES) {
      expect(resolveImage2Model(selection)).toEqual({
        model,
        ...(imageSize === undefined ? {} : { imageSize }),
        ...(quality === undefined ? {} : { quality }),
      })
      expect(isImage2ModelSelection(selection)).toBe(true)
    }
    expect(isImage2ModelSelection({ model: 'nano-banana-pro', quality: 'hd', size: '4K' })).toBe(false)
    expect(isImage2ModelSelection({ model: 'gpt-image-2', quality: 'hd', size: '1K' })).toBe(false)
    expect(isImage2ModelSelection({ model: 'gpt-image-2.5', quality: 'hd', size: '1K' })).toBe(false)
    expect(isImage2ModelSelection({ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '1K' })).toBe(false)
    expect(isImage2ModelSelection({ model: 'nano-banana-2.1', quality: 'hd', size: '1K' })).toBe(false)
    expect(isImage2ModelSelection({ model: 'nano-banana-3', quality: 'hd', size: '1K' })).toBe(false)
    expect(isImage2ModelSelection({ model: 'gpt-image-2.6', quality: 'standard' })).toBe(false)
    expect(isImage2ModelSelection({ model: 'gpt-image-2.6', quality: 'hd', size: '2K' })).toBe(false)
    expect(isImage2ModelSelection({ model: 'gpt-image-2.6', quality: 'hd', size: '4K' })).toBe(false)
    expect(IMAGE2_HD_SIZES).toEqual(['1K', '2K', '4K'])
    expect(IMAGE2_MODEL_CAPABILITIES['gpt-image-2.6'].hdSizes).toEqual(['1K'])
    for (const model of ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst'] as const) {
      expect(IMAGE2_MODEL_CAPABILITIES[model].hdSizes).toEqual(['2K', '4K'])
      expect(isImage2ModelSelection({ model, quality: 'standard' })).toBe(false)
      expect(isImage2ModelSelection({ model, quality: 'hd', size: '1K' })).toBe(false)
      expect(isImage2ModelSelection({ model, quality: 'hd', size: '3K' })).toBe(false)
    }
    expect(isImage2ModelSelection({ model: 'nano-banana-2.1', quality: 'standard' })).toBe(false)
    expect(isImage2ModelSelection({ model: 'gpt-image-2.5', quality: 'hd', size: '4K' })).toBe(false)
    expect(isImage2ModelSelection({ model: 'gpt-image-2.5-sunburst', quality: 'standard' })).toBe(false)
    expect(isImage2ModelSelection({ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '3K' })).toBe(false)
    expect(isImage2ModelSelection({ model: 'gpt-image-2.5', quality: 'standard', size: '4K' })).toBe(false)
    expect(isImage2ModelSelection({ model: 'sdxl', quality: 'standard' })).toBe(false)
    expect(isImage2ModelSelection({ model: 'gpt-image-2.5', quality: 'ultra' })).toBe(false)
    expect(isImage2ModelSelection(null)).toBe(false)
  })

  it('layers the optional background and effort axes onto any route', () => {
    expect(resolveImage2Model({ model: 'gpt-image-2.5', quality: 'standard', effort: 'high' }))
      .toEqual({ model: 'gpt-image-2.5', quality: 'high' })
    expect(resolveImage2Model({ model: 'gpt-image-2.5', quality: 'standard', effort: 'auto' }))
      .toEqual({ model: 'gpt-image-2.5' })
    expect(resolveImage2Model({
      model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', background: 'transparent', effort: 'max',
    })).toEqual({ model: 'gpt-image-2.5-sunburst', imageSize: '4K', quality: 'max', background: 'transparent' })

    expect(isImage2StoredModelSelection({ model: 'gpt-image-2.5', quality: 'standard', effort: 'high' })).toBe(true)
    expect(isImage2StoredModelSelection({ model: 'gpt-image-2', quality: 'standard' })).toBe(true)
    expect(isImage2ModelSelection({ model: 'gpt-image-2', quality: 'standard' })).toBe(false)
    expect(isImage2StoredModelSelection({ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '2K', background: 'transparent' })).toBe(true)
    expect(isImage2StoredModelSelection({ model: 'gpt-image-2.6-flare', quality: 'hd', size: '2K' })).toBe(true)
    expect(isImage2ModelSelection({ model: 'gpt-image-2.6-flare', quality: 'hd', size: '2K' })).toBe(false)
    expect(isImage2StoredModelSelection({ model: 'gpt-image-2.5', quality: 'standard', effort: 'ultra' })).toBe(false)
    expect(isImage2StoredModelSelection({ model: 'gpt-image-2.5', quality: 'standard', background: 'blur' })).toBe(false)
  })

  it('resolves effort on the GPT Image 2.6 Flare and Sunburst routes, where auto sends nothing', () => {
    for (const model of ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst'] as const) {
      expect(resolveImage2Model({ model, quality: 'hd', size: '2K', effort: 'auto' }))
        .toEqual({ model, imageSize: '2K' })
      expect(resolveImage2Model({ model, quality: 'hd', size: '2K', effort: 'high' }))
        .toEqual({ model, imageSize: '2K', quality: 'high' })
      expect(IMAGE2_MODEL_EFFORT_TIERS[model]).toEqual(['auto', 'low', 'medium', 'high'])
      expect(IMAGE2_EFFORT_MODELS).toContain(model)
    }
  })

  it.each(['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst'] as const)(
    'refuses %s at 1K before any vendor request',
    async (model) => {
      const fetchMock = vi.fn()
      vi.stubGlobal('fetch', fetchMock)
      const session = await createLiveSession(ctx, { id: SessionId(`image2-${model}-1k-refused`) })
      await expect(ctx.image2.generate({
        sessionId: session.id,
        prompt: '一只猫',
        model: { model, quality: 'hd', size: '1K' },
        aspectRatio: '9:16',
        variants: 1,
      })).rejects.toThrow(/supported model\/quality pair/u)
      expect(fetchMock).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['gpt-image-2.6-sunburst', '2K', '1152x2048'],
    ['gpt-image-2.6-sunburst', '4K', '2160x3840'],
  ] as const)('sends %s at %s as pixel dimensions and stores it in modelV5', async (model, size, pixels) => {
    const bodies: Record<string, unknown>[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: { body?: string }) => {
      if (!String(input).endsWith('/generate')) return pngResponse()
      bodies.push(JSON.parse(init?.body ?? '{}') as Record<string, unknown>)
      return jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
    }))
    const session = await createLiveSession(ctx, { id: SessionId(`image2-${model}-${size}`) })
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      model: { model, quality: 'hd', size, effort: 'medium' },
      aspectRatio: '9:16',
      variants: 1,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(bodies[0]).toMatchObject({ model, aspectRatio: pixels, quality: 'medium' })
    expect(bodies[0]).not.toHaveProperty('imageSize')
    expect(bodies[0]).not.toHaveProperty('outputFormat')
    expect(result.value.snapshot).toMatchObject({ model, imageSize: size })
    const start = session.snapshotEvents().find(event => event.type === 'image2/job-start')
    expect(start?.type === 'image2/job-start' ? start.data.modelV5 : undefined)
      .toEqual({ model, quality: 'hd', size, effort: 'medium' })
    for (const field of ['model', 'modelV2', 'modelV3', 'modelV4'] as const) {
      expect(start?.type === 'image2/job-start' ? start.data[field] : undefined).toBeUndefined()
    }
    const listed = await ctx.image2.list({})
    expect(listed.ok && listed.value.items[0]?.model).toEqual({ model, quality: 'hd', size, effort: 'medium' })
  })

  it.each([
    ['modelV5', { model: 'gpt-image-2.6-sunburst', quality: 'hd', size: '2K', effort: 'low' },
      { model: 'gpt-image-2.6-flare', quality: 'hd', size: '4K' }],
    ['modelV6', { model: 'nano-banana-3', quality: 'hd', size: '1K' },
      { model: 'nano-banana-3', quality: 'hd', size: '4K' }],
  ] as const)('round-trips a %s selection on the job and retried slot', (field, selection, retried) => {
    const data = image2JobEventDataOf({
      jobId: '00000000-0000-4000-8000-0000000000a5' as Image2JobId,
      prompt: '一只猫',
      aspectRatio: '1:1',
      variants: 2,
      model: selection,
      snapshot: {
        slots: [
          { index: 0, status: 'succeeded', attempt: 1 },
          { index: 1, status: 'succeeded', attempt: 2, model: retried },
        ],
        succeeded: 2, failed: 0, stopped: false, model: selection.model, imageSize: selection.size,
      },
    })
    expect(data[field]).toEqual(selection)
    expect(data.model).toBeUndefined()
    expect(data.snapshot.slots[1]?.[field]).toEqual(retried)
    expect(data.snapshot.slots[0]?.[field]).toBeUndefined()
    const value = image2JobEventValueOf(data)
    expect(value.model).toEqual(selection)
    expect(value.snapshot.slots[1]?.model).toEqual(retried)
  })

  it('moves a retired Flare request to 2.6 Sunburst at the original size and effort', async () => {
    const bodies: Record<string, unknown>[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: { body?: string }) => {
      if (!String(input).endsWith('/generate')) return pngResponse()
      bodies.push(JSON.parse(init?.body ?? '{}') as Record<string, unknown>)
      return jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
    }))
    const session = await createLiveSession(ctx, { id: SessionId('image2-hd-2k') })
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      model: { model: 'gpt-image-2.6-flare', quality: 'hd', size: '2K', effort: 'high' },
      aspectRatio: '9:16',
      variants: 1,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(bodies[0]).toMatchObject({ model: 'gpt-image-2.6-sunburst', aspectRatio: '1152x2048', quality: 'high' })
    expect(bodies[0]).not.toHaveProperty('imageSize')
    expect(result.value.snapshot).toMatchObject({ model: 'gpt-image-2.6-sunburst', imageSize: '2K' })
  })

  it('sends GPT Image 2.6 at 1K as a ratio tag plus imageSize and stores a GIF result', async () => {
    const bodies: Record<string, unknown>[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: { body?: string }) => {
      if (!String(input).endsWith('/generate')) {
        return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/gif' } })
      }
      bodies.push(JSON.parse(init?.body ?? '{}') as Record<string, unknown>)
      return jsonResponse({ results: [{ url: 'https://cdn.example/out.gif' }] })
    }))
    const session = await createLiveSession(ctx, { id: SessionId('image2-gpt-26-gif') })
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      model: { model: 'gpt-image-2.6', quality: 'hd', size: '1K' },
      aspectRatio: '9:16',
      variants: 1,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(bodies[0]).toMatchObject({ model: 'gpt-image-2.6', aspectRatio: '9:16', imageSize: '1K' })
    expect(bodies[0]).not.toHaveProperty('outputFormat')
    expect(bodies[0]).not.toHaveProperty('output_format')
    expect(bodies[0]).not.toHaveProperty('frame_count')
    expect(bodies[0]).not.toHaveProperty('frame_duration_ms')
    expect(result.value.snapshot).toMatchObject({ model: 'gpt-image-2.6', imageSize: '1K' })
    expect(result.value.snapshot.slots[0]?.image?.mediaType).toBe('image/gif')
    const start = session.snapshotEvents().find(event => event.type === 'image2/job-start')
    expect(start?.type === 'image2/job-start' ? start.data.modelV4 : undefined)
      .toEqual({ model: 'gpt-image-2.6', quality: 'hd', size: '1K' })
    expect(start?.type === 'image2/job-start' ? start.data.model : undefined).toBeUndefined()
    expect(start?.type === 'image2/job-start' ? start.data.modelV2 : undefined).toBeUndefined()
    expect(start?.type === 'image2/job-start' ? start.data.modelV3 : undefined).toBeUndefined()
    const listed = await ctx.image2.list({})
    expect(listed.ok && listed.value.items[0]?.model).toEqual({ model: 'gpt-image-2.6', quality: 'hd', size: '1K' })
    expect(listed.ok && listed.value.items[0]?.snapshot.slots[0]?.image?.mediaType).toBe('image/gif')
  })

  it('routes a retired transparent request to GPT Image 2.5 Sunburst at 4K', async () => {
    const bodies: Record<string, unknown>[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: { body?: string }) => {
      if (!String(input).endsWith('/generate')) return pngResponse()
      bodies.push(JSON.parse(init?.body ?? '{}') as Record<string, unknown>)
      return jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
    }))
    const session = await createLiveSession(ctx, { id: SessionId('image2-hd') })
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      model: { model: 'gpt-image-2', quality: 'hd', size: '4K', background: 'transparent' },
      aspectRatio: '9:16',
      variants: 1,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(bodies[0]).toMatchObject({ model: 'gpt-image-2.5-sunburst', aspectRatio: '2160x3840', background: 'transparent' })
    expect(bodies[0]).not.toHaveProperty('imageSize')
    expect(result.value.snapshot).toMatchObject({ model: 'gpt-image-2.5-sunburst', imageSize: '4K' })
  })

  it('defaults an omitted selection to GPT Image 2.5 standard and refuses an illegal pair', async () => {
    const bodies: Record<string, unknown>[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: { body?: string }) => {
      if (!String(input).endsWith('/generate')) return pngResponse()
      bodies.push(JSON.parse(init?.body ?? '{}') as Record<string, unknown>)
      return jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
    }))
    const session = await createLiveSession(ctx, { id: SessionId('image2-default-model') })
    await ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '9:16',
      variants: 1,
    })
    expect(bodies[0]).toMatchObject({ model: 'gpt-image-2.5' })
    expect(bodies[0]).not.toHaveProperty('imageSize')
    await expect(ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      model: { model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '3K' } as never,
      aspectRatio: '9:16',
      variants: 1,
    })).rejects.toThrow(/supported model\/quality pair/u)
  })

  it('sends the compiled prompt, records both prompts, and replays them on a slot retry', async () => {
    const prompts: string[] = []
    let generateCalls = 0
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: { body?: string }) => {
      if (!String(input).endsWith('/generate')) return pngResponse()
      generateCalls += 1
      prompts.push((JSON.parse(init?.body ?? '{}') as { prompt: string }).prompt)
      if (generateCalls === 1) return new Response('nope', { status: 401 })
      return jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
    }))
    const session = await createLiveSession(ctx, { id: SessionId('image2-prompt') })
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '把 @帽子 放到桌上',
      generationPrompt: '把 参考图1（帽子） 放到桌上',
      model: { model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', effort: 'high' },
      aspectRatio: '9:16',
      variants: 1,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(prompts.every(prompt => prompt === '把 参考图1（帽子） 放到桌上')).toBe(true)
    const start = session.snapshotEvents().find(event => event.type === 'image2/job-start')
    expect(start?.type).toBe('image2/job-start')
    if (start?.type !== 'image2/job-start') return
    expect(start.data.prompt).toBe('把 @帽子 放到桌上')
    expect(start.data.generationPrompt).toBe('把 参考图1（帽子） 放到桌上')
    expect(start.data.model).toEqual({ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', effort: 'high' })

    const listed = await ctx.image2.list({})
    expect(listed.ok).toBe(true)
    if (!listed.ok) return
    expect(listed.value.items[0]).toMatchObject({
      sessionId: session.id,
      prompt: '把 @帽子 放到桌上',
      generationPrompt: '把 参考图1（帽子） 放到桌上',
      model: { model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', effort: 'high' },
    })

    prompts.length = 0
    const retried = await ctx.image2.retrySlot({
      sessionId: session.id,
      jobId: result.value.jobId,
      index: 0,
    })
    expect(retried.ok).toBe(true)
    // The retry replays the row, not the composer: same compiled prompt.
    expect(prompts).toEqual(['把 参考图1（帽子） 放到桌上'])
  })

  it('omits generationPrompt from the event when it equals the prompt', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate')
        ? jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
        : pngResponse()))
    const session = await createLiveSession(ctx, { id: SessionId('image2-plain-prompt') })
    await ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      generationPrompt: '一只猫',
      aspectRatio: '9:16',
      variants: 1,
    })
    const start = session.snapshotEvents().find(event => event.type === 'image2/job-start')
    if (start?.type !== 'image2/job-start') return
    expect(start.data.generationPrompt).toBeUndefined()
  })
})

describe('Image2 regenerate', () => {

  it.each([
    ['nano-banana-2.1', 'nano-banana-2.1', '2K'],
    ['gpt-image-2', 'gpt-image-2.5', undefined],
  ] as const)('keeps %s history and templates readable while replaying with %s', async (model, replacement, size) => {
    const bodies: Record<string, unknown>[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: { body?: string }) => {
      if (!String(input).endsWith('/generate')) return pngResponse()
      bodies.push(JSON.parse(init?.body ?? '{}') as Record<string, unknown>)
      return jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
    }))
    const session = await createLiveSession(ctx, { id: SessionId('image2-legacy-standard') })
    const legacy = image2HistoryItemSchema.parse({
      jobId: '00000000-0000-4000-8000-000000000031', createdAt: 31,
      sessionId: session.id, prompt: '旧图片', generationPrompt: '旧图片',
      model: { model, quality: 'standard' },
      aspectRatio: '1:1', variants: 1,
      snapshot: { slots: [{ index: 0, status: 'failed', attempt: 1, error: 'failed' }],
        succeeded: 0, failed: 1, stopped: false, model },
      references: [], favorite: false,
    })
    const history = ctx.storageDomain.get('image2_history')
    const templates = ctx.storageDomain.get('image2_templates')
    if (history === undefined || templates === undefined) throw new Error('Image2 domains not open')
    await history.table('jobs').put(legacy.jobId, legacy)
    const template = image2SavedTemplateSchema.parse({
      id: '00000000-0000-4000-8000-000000000032', createdAt: 32,
      title: '旧模板', prompt: '旧图片', model: legacy.model,
    })
    await templates.table('templates').put(template.id, template)
    const listed = await ctx.image2.list({})
    const saved = await ctx.image2.listTemplates({})
    expect(listed.ok && listed.value.items[0]?.model).toEqual(legacy.model)
    expect(saved.ok && saved.value.items[0]?.model).toEqual(legacy.model)

    const resolvedSelection = size === undefined
      ? { model: replacement, quality: 'standard' }
      : { model: replacement, quality: 'hd', size }
    const again = await ctx.image2.regenerate({ sessionId: session.id, jobId: legacy.jobId })
    expect(again.ok).toBe(true)
    if (!again.ok) return
    const retry = await ctx.image2.retrySlot({ sessionId: session.id, jobId: legacy.jobId, index: 0 })
    expect(retry.ok).toBe(true)
    if (!retry.ok) return
    expect(bodies.map(body => [body.model, body.imageSize])).toEqual([[replacement, size], [replacement, size]])
    expect(retry.value.snapshot.slots[0]?.model)
      .toEqual(resolvedSelection)
    const retriedEvent = session.snapshotEvents().filter(event => event.type === 'image2/job-end').at(-1)
    expect(retriedEvent?.type === 'image2/job-end' ? image2JobEventValueOf(retriedEvent.data).model : undefined)
      .toEqual(legacy.model)
    const after = await ctx.image2.list({})
    expect(after.ok && after.value.items.find(item => item.jobId === legacy.jobId)?.model).toEqual(legacy.model)
    expect(after.ok && after.value.items.find(item => item.jobId === again.value.jobId)?.model)
      .toEqual(resolvedSelection)
  })

  it('re-rolls a recorded job as a new job on the same recorded parameters', async () => {
    stubOkVendor()
    const session = await createLiveSession(ctx, { id: SessionId('image2-reroll') })
    const first = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      generationPrompt: '一只猫，参考图1（猫）',
      model: { model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', effort: 'high' },
      aspectRatio: '16:9',
      variants: 1,
    })
    expect(first.ok).toBe(true)
    if (!first.ok) return

    const again = await ctx.image2.regenerate({ sessionId: session.id, jobId: first.value.jobId })
    expect(again.ok).toBe(true)
    if (!again.ok) return
    expect(again.value.jobId).not.toBe(first.value.jobId)

    const starts = session.snapshotEvents().filter(event => event.type === 'image2/job-start')
    expect(starts).toHaveLength(2)
    const reroll = starts[1]
    if (reroll?.type !== 'image2/job-start') return
    expect(reroll.data).toMatchObject({
      jobId: again.value.jobId,
      prompt: '一只猫',
      generationPrompt: '一只猫，参考图1（猫）',
      model: { model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', effort: 'high' },
      aspectRatio: '16:9',
      variants: 1,
    })

    // Both runs are their own history rows: a re-roll never overwrites the
    // images the reader is looking at.
    const listed = await ctx.image2.list({})
    expect(listed.ok).toBe(true)
    if (!listed.ok) return
    expect(listed.value.items.map(item => item.jobId).sort())
      .toEqual([first.value.jobId, again.value.jobId].sort())
  })

  it.each(['gpt-image-2.5', 'gpt-image-2.6'] as const)('compares %s with the other GPT model, including history regeneration', async (primary) => {
    const models: string[] = []
    const bananaSizes: unknown[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: { body?: string }) => {
      if (!String(input).endsWith('/generate')) return pngResponse()
      const body = JSON.parse(init?.body ?? '{}') as Record<string, unknown>
      models.push(String(body.model))
      if (body.model === 'nano-banana-2.1') bananaSizes.push(body.imageSize)
      return jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
    }))
    const session = await createLiveSession(ctx, { id: SessionId('image2-reroll-references') })
    const first = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '夕阳下的房子',
      aspectRatio: '4:3',
      variants: 1,
      model: primary === 'gpt-image-2.5'
        ? { model: primary, quality: 'standard' }
        : { model: primary, quality: 'hd', size: '1K' },
      includeReferenceModels: true,
    })
    expect(first.ok).toBe(true)
    if (!first.ok) return
    expect(models).toHaveLength(6)
    const reference = primary === 'gpt-image-2.5' ? 'gpt-image-2.6' : 'gpt-image-2.5'
    expect(first.value.snapshot.referenceModels?.map(item => item.model)).toEqual([
      reference, 'nano-banana-fast', 'nano-banana-2-lite', 'nano-banana-2.1', 'nano-banana-3',
    ])
    expect(models.filter(model => model === primary)).toHaveLength(1)
    expect(models.filter(model => model === reference)).toHaveLength(1)
    expect(models.filter(model => model === 'nano-banana-2.1')).toHaveLength(1)
    expect(bananaSizes).toEqual(['2K'])
    const listed = await ctx.image2.list({})
    expect(listed.ok && listed.value.items[0]?.snapshot.referenceModels?.[0]?.model).toBe(reference)
    models.length = 0
    const again = await ctx.image2.regenerate({ sessionId: session.id, jobId: first.value.jobId })
    expect(again.ok).toBe(true)
    expect(models).toHaveLength(6)
    expect(bananaSizes).toEqual(['2K', '2K'])
    for (const model of [reference, 'nano-banana-fast', 'nano-banana-2-lite', 'nano-banana-2.1', 'nano-banana-3']) {
      expect(models.filter(actual => actual === model)).toHaveLength(1)
    }
    const starts = session.snapshotEvents().filter(event => event.type === 'image2/job-start')
    expect(starts).toHaveLength(2)
    expect(starts.every(event => image2JobEventValueOf(event.data).snapshot.referenceModels?.[0]?.model === reference))
      .toBe(true)
    expect(starts[0]?.data.snapshot.referenceModelsV5?.[0]?.model).toBe(reference)
    expect(starts[0]?.data.snapshot.referenceModels).toBeUndefined()
    expect(starts[0]?.data.snapshot.referenceModelsV2).toBeUndefined()
    const legacyReferences = primary === 'gpt-image-2.5'
      ? starts[0]?.data.snapshot.referenceModelsV4
      : starts[0]?.data.snapshot.referenceModelsV3
    expect(legacyReferences?.map(item => item.model)).toEqual([
      reference, 'nano-banana-fast', 'nano-banana-2-lite', 'nano-banana-2.1',
    ])
    expect(starts[1]?.type === 'image2/job-start' ? starts[1].data.includeReferenceModels : undefined).toBe(true)
  })

  it('converts a legacy Nano Banana 2.1 standard request to 2K and calls both GPT references', async () => {
    const bodies: Record<string, unknown>[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: { body?: string }) => {
      if (!String(input).endsWith('/generate')) return pngResponse()
      bodies.push(JSON.parse(init?.body ?? '{}') as Record<string, unknown>)
      return jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
    }))
    const session = await createLiveSession(ctx, { id: SessionId('image2-nano-banana-21') })
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '窗边的白瓷杯',
      aspectRatio: '1:1',
      variants: 1,
      model: { model: 'nano-banana-2.1', quality: 'standard' },
      includeReferenceModels: true,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const primary = bodies.find(body => body.model === 'nano-banana-2.1')
    expect(primary).toBeDefined()
    expect(primary?.imageSize).toBe('2K')
    expect(result.value.snapshot.referenceModels?.map(item => item.model)).toEqual([
      'gpt-image-2.5', 'gpt-image-2.6', 'nano-banana-fast', 'nano-banana-2-lite', 'nano-banana-3',
    ])
    expect(bodies.some(body => body.model === 'nano-banana-2')).toBe(false)
    expect(bodies.filter(body => body.model === 'nano-banana-2.1')).toHaveLength(1)
    expect(bodies.filter(body => body.model === 'gpt-image-2')).toHaveLength(0)
    const start = session.snapshotEvents().find(event => event.type === 'image2/job-start')
    expect(start?.type === 'image2/job-start' ? start.data.modelV3 : undefined)
      .toEqual({ model: 'nano-banana-2.1', quality: 'hd', size: '2K' })
    expect(start?.type === 'image2/job-start' ? start.data.model : undefined).toBeUndefined()
    expect(start?.type === 'image2/job-start' ? start.data.modelV2 : undefined).toBeUndefined()
    expect(start?.type === 'image2/job-start' ? start.data.snapshot.referenceModels : undefined).toBeUndefined()
    expect(start?.type === 'image2/job-start' ? start.data.snapshot.referenceModelsV2 : undefined).toBeUndefined()
    expect(start?.type === 'image2/job-start' ? start.data.snapshot.referenceModelsV3 : undefined).toBeUndefined()
    expect(start?.type === 'image2/job-start' ? start.data.snapshot.referenceModelsV4?.map(item => item.model) : undefined)
      .toEqual(['gpt-image-2.5', 'gpt-image-2.6', 'nano-banana-fast', 'nano-banana-2-lite'])
    expect(start?.type === 'image2/job-start' ? start.data.snapshot.referenceModelsV5?.map(item => item.model) : undefined)
      .toEqual(['gpt-image-2.5', 'gpt-image-2.6', 'nano-banana-fast', 'nano-banana-2-lite', 'nano-banana-3'])
    expect(bodies.find(body => body.model === 'gpt-image-2.6')?.imageSize).toBe('1K')
    const listed = await ctx.image2.list({})
    expect(listed.ok && listed.value.items[0]?.model).toEqual({ model: 'nano-banana-2.1', quality: 'hd', size: '2K' })
  })

  it('sends imageSize only for a Nano Banana 2.1 HD selection', async () => {
    const bodies: Record<string, unknown>[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: { body?: string }) => {
      if (!String(input).endsWith('/generate')) return pngResponse()
      bodies.push(JSON.parse(init?.body ?? '{}') as Record<string, unknown>)
      return jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
    }))
    const session = await createLiveSession(ctx, { id: SessionId('image2-nano-banana-21-hd') })
    for (const size of ['2K', '4K'] as const) {
      const result = await ctx.image2.generate({
        sessionId: session.id,
        prompt: '窗边的白瓷杯',
        aspectRatio: '1:1',
        variants: 1,
        model: { model: 'nano-banana-2.1', quality: 'hd', size },
      })
      expect(result.ok).toBe(true)
    }
    expect(bodies.map(body => body.imageSize)).toEqual(['2K', '4K'])
    expect(bodies.every(body => body.model === 'nano-banana-2.1' && body.quality === undefined)).toBe(true)
  })

  it('accepts a Nano Banana 2.1 history row and still reads an older model id', () => {
    const current = image2HistoryItemSchema.parse({
      jobId: '00000000-0000-4000-8000-000000000021',
      createdAt: 21,
      sessionId: 'session-1',
      prompt: 'schema',
      generationPrompt: 'schema',
      model: { model: 'nano-banana-2.1', quality: 'hd', size: '2K' },
      aspectRatio: '1:1',
      variants: 1,
      snapshot: {
        slots: [{ index: 0, status: 'succeeded', attempt: 1 }],
        succeeded: 1, failed: 0, stopped: false, model: 'nano-banana-2.1', imageSize: '2K',
        referenceModels: [
          { model: 'gpt-image-2', status: 'succeeded' },
          { model: 'nano-banana-2.1', status: 'failed', error: 'stopped' },
        ],
      },
      references: [],
      favorite: false,
    })
    expect(current.model).toEqual({ model: 'nano-banana-2.1', quality: 'hd', size: '2K' })
    const older = image2HistoryItemSchema.parse({
      jobId: '00000000-0000-4000-8000-000000000022',
      createdAt: 22,
      sessionId: 'session-1',
      prompt: 'schema',
      generationPrompt: 'schema',
      model: { model: 'gpt-image-2', quality: 'standard' },
      aspectRatio: '1:1',
      variants: 1,
      snapshot: {
        slots: [{ index: 0, status: 'succeeded', attempt: 1 }],
        succeeded: 1, failed: 0, stopped: false, model: 'gpt-image-2',
        referenceModels: [{ model: 'nano-banana-2', status: 'succeeded' }],
      },
      references: [],
      favorite: false,
    })
    expect(older.model).toEqual({ model: 'gpt-image-2', quality: 'standard' })
    expect(older.snapshot.referenceModels?.[0]?.model).toBe('nano-banana-2')
  })

  it('rejects a re-roll of a job no history row answers to', async () => {
    const session = await createLiveSession(ctx, { id: SessionId('image2-reroll-missing') })
    const jobId = '00000000-0000-4000-8000-0000000000ff' as never
    await expect(ctx.image2.regenerate({ sessionId: session.id, jobId }))
      .resolves.toEqual({ ok: false, error: { code: 'job-not-found', jobId } })
  })

  it('rejects a re-roll without a live Session', async () => {
    const sessionId = SessionId('image2-reroll-nosession')
    await expect(ctx.image2.regenerate({
      sessionId,
      jobId: '00000000-0000-4000-8000-000000000000' as never,
    })).resolves.toEqual({ ok: false, error: { code: 'session-not-found', sessionId } })
  })
})

describe('Image2 saved templates', () => {
  const thumbnail = {
    attachmentId: AttachmentId(`sha256:${'ab'.repeat(31)}01`),
    mediaType: 'image/png' as const,
    bytes: 3,
    width: 64,
    height: 64,
  }

  it('saves, lists, renames, and deletes one template', async () => {
    const saved = await ctx.image2.saveTemplate({
      title: '  夜间直闪  ',
      prompt: '把这张照片变成夜间直闪风格',
      model: { model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', background: 'transparent' },
      aspectRatio: '3:4',
      thumbnail,
    })
    expect(saved.ok).toBe(true)
    if (!saved.ok) return
    expect(saved.value).toMatchObject({
      title: '夜间直闪',
      prompt: '把这张照片变成夜间直闪风格',
      model: { model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', background: 'transparent' },
      aspectRatio: '3:4',
      thumbnail,
    })

    const listed = await ctx.image2.listTemplates({})
    expect(listed.ok).toBe(true)
    if (!listed.ok) return
    expect(listed.value.items).toHaveLength(1)
    expect(listed.value.order).toEqual({ ids: [] })

    const renamed = await ctx.image2.renameTemplate({ id: saved.value.id, title: '夜色' })
    expect(renamed.ok).toBe(true)
    if (!renamed.ok) return
    expect(renamed.value.title).toBe('夜色')
    // A rename to the title it already carries is not a write.
    await expect(ctx.image2.renameTemplate({ id: saved.value.id, title: '夜色' }))
      .resolves.toMatchObject({ ok: true, value: { title: '夜色' } })

    await expect(ctx.image2.deleteTemplate({ id: saved.value.id }))
      .resolves.toEqual({ ok: true, value: { absent: true } })
    const empty = await ctx.image2.listTemplates({})
    expect(empty.ok && empty.value.items).toEqual([])
  })

  it('survives a reopen of the durable domain', async () => {
    const saved = await ctx.image2.saveTemplate({ title: '模板', prompt: '提示词' })
    expect(saved.ok).toBe(true)
    if (!saved.ok) return
    await ctx.image2.setTemplateOrder({ ids: ['tpl-ecommerce', saved.value.id] })

    // A second service over the same medium, so the read is a reopen rather
    // than this context's own in-memory answer.
    const reopened = new Context()
    contexts.push(reopened)
    await reopened.plugin(SessionStore)
    await reopened.plugin(Storage)
    await reopened.plugin(StorageJson, { root: join(root ?? '', 'storage') })
    await reopened.plugin(StorageDomain, { backend: 'json' })
    await reopened.plugin(MemoryStore)
    await reopened.plugin(ImageGenerationService, {
      baseUrl: BASE_URL,
      apiKeyEnv: API_KEY_ENV,
      pollIntervalMs: 1,
    })
    await reopened.plugin(Image2ModeService)
    const listed = await reopened.image2.listTemplates({})
    expect(listed.ok).toBe(true)
    if (!listed.ok) return
    expect(listed.value.items.map(item => item.title)).toEqual(['模板'])
    expect(listed.value.order.ids).toEqual(['tpl-ecommerce', saved.value.id])
  })

  it('drops a deleted template from the stored arrangement', async () => {
    const saved = await ctx.image2.saveTemplate({ title: '模板', prompt: '提示词' })
    if (!saved.ok) return
    await ctx.image2.setTemplateOrder({ ids: [saved.value.id, 'tpl-triptych'] })
    await ctx.image2.deleteTemplate({ id: saved.value.id })
    const listed = await ctx.image2.listTemplates({})
    expect(listed.ok && listed.value.order.ids).toEqual(['tpl-triptych'])
  })

  it('refuses a blank or over-long title, a blank prompt, and a repeated id', async () => {
    await expect(ctx.image2.saveTemplate({ title: '   ', prompt: '提示词' }))
      .rejects.toThrow(/template title/)
    await expect(ctx.image2.saveTemplate({ title: 'x'.repeat(41), prompt: '提示词' }))
      .rejects.toThrow(/template title/)
    await expect(ctx.image2.saveTemplate({ title: '模板', prompt: '  ' }))
      .rejects.toThrow(/template prompt/)
    await expect(ctx.image2.setTemplateOrder({ ids: ['a', 'a'] }))
      .rejects.toThrow(/at most once/)
  })

  it('rejects renaming a template that is not there', async () => {
    const id = '00000000-0000-4000-8000-0000000000aa' as never
    await expect(ctx.image2.renameTemplate({ id, title: '模板' }))
      .resolves.toEqual({ ok: false, error: { code: 'template-not-found', id } })
    // Deleting one that is not there is the stable absent postcondition.
    await expect(ctx.image2.deleteTemplate({ id }))
      .resolves.toEqual({ ok: true, value: { absent: true } })
  })
})

describe('Image2 panel split', () => {
  // Small on purpose: the store's test limits cap one batch at a megabyte, and
  // four panels of pure noise do not compress.
  const SOURCE_WIDTH = 300
  const SOURCE_HEIGHT = 400

  /** One hero panel beside a stack of three, separated by white gutters. */
  async function collage(): Promise<Buffer> {
    const rgb = Buffer.alloc(SOURCE_WIDTH * SOURCE_HEIGHT * 3, 255)
    const paint = (left: number, top: number, width: number, height: number, seed: number): void => {
      for (let y = top; y < top + height; y++) {
        for (let x = left; x < left + width; x++) {
          const offset = (y * SOURCE_WIDTH + x) * 3
          rgb[offset] = (x * 37 + y * 91 + seed) % 256
          rgb[offset + 1] = (x * 17 + y * 53 + seed) % 256
          rgb[offset + 2] = (x * 29 + y * 11 + seed) % 256
        }
      }
    }
    paint(0, 0, 196, SOURCE_HEIGHT, 0)
    paint(200, 0, 100, 130, 40)
    paint(200, 134, 100, 130, 80)
    paint(200, 268, 100, 132, 120)
    return sharp(rgb, { raw: { width: SOURCE_WIDTH, height: SOURCE_HEIGHT, channels: 3 } }).png().toBuffer()
  }

  /** The stored reference the split reads; `readImage` echoes it back. */
  function source(name?: string): ImageAttachmentRef {
    return {
      attachmentId: AttachmentId(`sha256:${'ef'.repeat(32)}`),
      mediaType: 'image/png',
      bytes: storedBytes.byteLength,
      width: SOURCE_WIDTH,
      height: SOURCE_HEIGHT,
      ...name === undefined ? {} : { name },
    }
  }

  it('returns session-not-found for both operations without a live Session', async () => {
    const sessionId = SessionId('image2-split-missing')
    const image = source()

    await expect(ctx.image2.detectPanels({ sessionId, image }))
      .resolves.toEqual({ ok: false, error: { code: 'session-not-found', sessionId } })
    await expect(ctx.image2.splitPanels({
      sessionId,
      image,
      boxes: [{ left: 0, top: 0, width: 10, height: 10 }],
    })).resolves.toEqual({ ok: false, error: { code: 'session-not-found', sessionId } })
    expect(savedImages).toHaveLength(0)
  })

  it('proposes the panels of a collage without committing anything', async () => {
    storedBytes = await collage()
    const session = await createLiveSession(ctx, { id: SessionId('image2-split-detect') })

    const result = await ctx.image2.detectPanels({ sessionId: session.id, image: source() })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.boxes).toHaveLength(4)
    expect(result.value.boxes[0]?.width).toBeGreaterThan(150)
    expect(savedImages).toHaveLength(0)
    expect(session.snapshotEvents().some(event => event.type === 'image2/split')).toBe(false)
  })

  it('reads a picture with no separator as nothing to split', async () => {
    const rgb = Buffer.alloc(200 * 200 * 3, 255)
    for (let index = 0; index < rgb.length; index++) rgb[index] = (index * 31) % 256
    storedBytes = await sharp(rgb, { raw: { width: 200, height: 200, channels: 3 } }).png().toBuffer()
    const session = await createLiveSession(ctx, { id: SessionId('image2-split-plain') })

    const result = await ctx.image2.detectPanels({
      sessionId: session.id,
      image: { ...source(), width: 200, height: 200 },
    })

    expect(result).toEqual({ ok: true, value: { boxes: [] } })
  })

  it('commits the confirmed panels and records the cut in the session log', async () => {
    storedBytes = await collage()
    const session = await createLiveSession(ctx, { id: SessionId('image2-split-commit') })
    const image = source('collage.png')
    const detected = await ctx.image2.detectPanels({ sessionId: session.id, image })
    expect(detected.ok).toBe(true)
    if (!detected.ok) return

    const result = await ctx.image2.splitPanels({
      sessionId: session.id,
      image,
      boxes: detected.value.boxes,
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.panels).toHaveLength(4)
    expect(savedImages.map(saved => saved.name)).toEqual([
      'collage-01.png', 'collage-02.png', 'collage-03.png', 'collage-04.png',
    ])
    const event = session.snapshotEvents().find(entry => entry.type === 'image2/split')
    expect(event?.data).toMatchObject({
      splitId: result.value.splitId,
      source: image,
      boxes: detected.value.boxes,
      panels: result.value.panels,
    })
  })

  it('numbers panels under a plain stem when the source carries no name', async () => {
    storedBytes = await collage()
    const session = await createLiveSession(ctx, { id: SessionId('image2-split-unnamed') })

    const result = await ctx.image2.splitPanels({
      sessionId: session.id,
      image: source(),
      boxes: [{ left: 0, top: 0, width: 100, height: 100 }],
    })

    expect(result.ok).toBe(true)
    expect(savedImages.map(saved => saved.name)).toEqual(['panel-01.png'])
  })

  it('keeps a dotless source name whole when numbering its panels', async () => {
    storedBytes = await collage()
    const session = await createLiveSession(ctx, { id: SessionId('image2-split-dotless') })

    await ctx.image2.splitPanels({
      sessionId: session.id,
      image: source('collage'),
      boxes: [{ left: 0, top: 0, width: 100, height: 100 }],
    })

    expect(savedImages.map(saved => saved.name)).toEqual(['collage-01.png'])
  })

  it('refuses a box count outside what one split may commit', async () => {
    storedBytes = await collage()
    const session = await createLiveSession(ctx, { id: SessionId('image2-split-count') })
    const image = source()
    const box = { left: 0, top: 0, width: 10, height: 10 }

    await expect(ctx.image2.splitPanels({ sessionId: session.id, image, boxes: [] }))
      .rejects.toThrow('1..16 panel boxes')
    await expect(ctx.image2.splitPanels({
      sessionId: session.id,
      image,
      boxes: Array.from({ length: 17 }, () => box),
    })).rejects.toThrow('1..16 panel boxes')
    expect(savedImages).toHaveLength(0)
  })

  it('refuses a box that is not whole pixels inside the source image', async () => {
    storedBytes = await collage()
    const session = await createLiveSession(ctx, { id: SessionId('image2-split-bounds') })
    const image = source()
    const refused = [
      { left: -1, top: 0, width: 10, height: 10 },
      { left: 0, top: -1, width: 10, height: 10 },
      { left: 0, top: 0, width: 0, height: 10 },
      { left: 0, top: 0, width: 10, height: 0 },
      { left: 0, top: 0, width: 10.5, height: 10 },
      { left: SOURCE_WIDTH - 5, top: 0, width: 10, height: 10 },
      { left: 0, top: SOURCE_HEIGHT - 5, width: 10, height: 10 },
    ]

    for (const box of refused) {
      await expect(ctx.image2.splitPanels({ sessionId: session.id, image, boxes: [box] }))
        .rejects.toThrow('whole pixels inside the source image')
    }
    expect(savedImages).toHaveLength(0)
  })
})

describe('Image2 restart recovery', () => {
  /** A session header for a restored log. */
  const header = (id: string): SessionHeader => ({
    version: SESSION_FORMAT_VERSION,
    id: SessionId(id),
    createdAt: 1,
    cwd: '/workspace',
    isSeeded: false,
  })

  /** One job event exactly as an earlier process would have written it. */
  const jobEvent = (type: string, seq: number, slots: readonly Record<string, unknown>[]): SessionEvent => ({
    type,
    seq: SessionSeq(seq),
    time: seq + 1,
    data: {
      jobId: '11111111-1111-4111-8111-111111111111',
      prompt: '一只猫',
      model: { model: 'gpt-image-2.5', quality: 'standard' },
      aspectRatio: '3:4',
      variants: 2,
      snapshot: { slots, succeeded: 0, failed: 0, stopped: false, model: 'gpt-image-2.5' },
    },
  } as SessionEvent)

  beforeEach(async () => {
    await ctx.plugin(SessionProjectionRegistry)
  })

  const layerSource: ImageAttachmentRef = {
    attachmentId: AttachmentId(`sha256:${'ab'.repeat(32)}`), mediaType: 'image/png',
    bytes: 3, width: 64, height: 64,
  }

  it('releases the composer on acceptance and publishes one stack for the shared operation', async () => {
    const session = await createLiveSession(ctx, { id: SessionId('layer-accept') })
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof ctx.imageGeneration.splitNanoLayers>>>()
    const release = (): void => { pending.resolve({ layers: [layerSource], provider: 'grsai' }) }
    const split = vi.spyOn(ctx.imageGeneration, 'splitNanoLayers').mockImplementation((_source, signal) => {
      signal?.addEventListener('abort', release, { once: true })
      return pending.promise.finally(() => { signal?.removeEventListener('abort', release) })
    })
    const request = { sessionId: session.id, image: layerSource }
    try {
      const receipt = await ctx.image2.splitLayers({ ...request, returnOnStart: true })
      if (!receipt.ok) throw new Error('split was rejected')
      expect(receipt.value).toMatchObject({ status: 'running', attempt: 1 })
      const result = ctx.image2.splitLayers(request)
      release()
      await expect(result).resolves.toMatchObject({ ok: true, value: { splitId: receipt.value.splitId, layers: [layerSource] } })
    } finally {
      release()
    }
    expect(split).toHaveBeenCalledTimes(1)
    expect(split).toHaveBeenCalledWith(
      layerSource, expect.any(AbortSignal), { instruction: IMAGE2_LAYER_SPLIT_INSTRUCTION },
    )
    expect(session.snapshotEvents().filter(event => event.type === 'image2/layers')).toHaveLength(1)
    expect(session.snapshotEvents().find(event => event.type === 'image2/layer-task')?.data).toMatchObject({
      instruction: IMAGE2_LAYER_SPLIT_INSTRUCTION,
    })
  })

  it('shares concurrent splits and retries only the recorded failure in place', async () => {
    const session = await createLiveSession(ctx, { id: SessionId('layer-retry') })
    const request = { sessionId: session.id, image: layerSource }
    const split = vi.spyOn(ctx.imageGeneration, 'splitNanoLayers')
      .mockRejectedValueOnce(new Error('provider unavailable'))
      .mockResolvedValueOnce({ layers: [layerSource], provider: 'google' })
    const failed = await Promise.all([ctx.image2.splitLayers(request), ctx.image2.splitLayers(request)])
    expect(split).toHaveBeenCalledTimes(1)
    expect(failed[0]).toMatchObject({ ok: false, error: { recorded: true } })
    const start = session.snapshotEvents().find(event => event.type === 'image2/layer-task')
    if (start?.type !== 'image2/layer-task') throw new Error('missing split start')
    const { splitId, attempt } = start.data
    const retry = { ...request, retry: { splitId, attempt } }
    await expect(ctx.image2.splitLayers(retry)).resolves.toMatchObject({ ok: true, value: { splitId, attempt: 2 } })
    await expect(ctx.image2.splitLayers(retry)).resolves.toMatchObject({ ok: false })
    expect(split).toHaveBeenCalledTimes(2)
    expect(session.snapshotEvents().filter(event => event.type.startsWith('image2/'))).toMatchObject([
      { type: 'image2/layer-task', data: { splitId, attempt: 1, status: 'running', instruction: IMAGE2_LAYER_SPLIT_INSTRUCTION } },
      { type: 'image2/layer-task', data: { splitId, attempt: 1, status: 'failed', message: 'provider unavailable', instruction: IMAGE2_LAYER_SPLIT_INSTRUCTION } },
      { type: 'image2/layer-task', data: { splitId, attempt: 2, status: 'running', instruction: IMAGE2_LAYER_SPLIT_INSTRUCTION } },
      { type: 'image2/layers', data: { splitId, attempt: 2, provider: 'google' } },
    ])
  })

  it('wraps a caller instruction and retries a recorded split without one using the legacy vendor prompt', async () => {
    const session = await createLiveSession(ctx, { id: SessionId('layer-instruction') })
    const split = vi.spyOn(ctx.imageGeneration, 'splitNanoLayers')
      .mockResolvedValueOnce({ layers: [layerSource], provider: 'grsai' })
      .mockResolvedValueOnce({ layers: [layerSource], provider: 'google' })
    await expect(ctx.image2.splitLayers({
      sessionId: session.id, image: layerSource, instruction: '只拆标题文字',
    })).resolves.toMatchObject({ ok: true })
    expect(split).toHaveBeenCalledWith(
      layerSource, expect.any(AbortSignal), { instruction: '只拆标题文字' },
    )
    await expect(ctx.image2.splitLayers({
      sessionId: session.id, image: layerSource, instruction: '   ',
    })).resolves.toMatchObject({ ok: false, error: { message: '图层拆分说明不能为空' } })

    const legacy = await createLiveSession(ctx, { id: SessionId('layer-legacy-retry'),
      meta: header('layer-legacy-retry'),
      seed: [{
        type: 'image2/layer-task', seq: SessionSeq(0), time: 1, ignorable: true,
        data: {
          splitId: 'legacy-split' as Image2SplitId, source: layerSource,
          status: 'failed', attempt: 1, message: 'provider unavailable',
        },
      }],
    })
    await vi.waitFor(() => {
      expect(legacy.snapshotEvents().some(event => event.type === 'image2/layer-task')).toBe(true)
    })
    await expect(ctx.image2.splitLayers({
      sessionId: legacy.id, image: layerSource,
      retry: { splitId: 'legacy-split' as Image2SplitId, attempt: 1 },
    })).resolves.toMatchObject({ ok: true, value: { attempt: 2 } })
    expect(split).toHaveBeenLastCalledWith(
      layerSource, expect.any(AbortSignal), { useLegacyPrompt: true },
    )
  })

  it('marks an orphaned split interrupted without resubmitting it or touching finished stacks', async () => {
    const split = vi.spyOn(ctx.imageGeneration, 'splitNanoLayers')
    const task = { splitId: 'lost' as Image2SplitId, source: layerSource, status: 'running' as const, attempt: 1 }
    const session = await createLiveSession(ctx, { id: SessionId('layer-reopen'),
      meta: header('layer-reopen'),
      seed: [
        { type: 'image2/layer-task', seq: SessionSeq(0), time: 1, ignorable: true, data: task },
        { type: 'image2/layers', seq: SessionSeq(1), time: 2, ignorable: true,
          data: { splitId: 'legacy' as Image2SplitId, source: layerSource, layers: [layerSource], provider: 'google' } },
      ],
    })
    await vi.waitFor(() => {
      expect(session.snapshotEvents().at(-1)).toMatchObject({
        type: 'image2/layer-task', data: { ...task, status: 'interrupted' },
      })
    })
    expect(split).not.toHaveBeenCalled()
  })

  it('stops a recovery poll without closing its unconfirmed task during profile shutdown', async () => {
    const entered = Promise.withResolvers<undefined>()
    vi.stubGlobal('fetch', vi.fn(async (_input: string | URL, init?: RequestInit) => {
      entered.resolve(undefined)
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => { reject(new Error('recovery aborted')) }, { once: true })
      })
    }))
    const generating = [
      { index: 0, status: 'generating', attempt: 1, taskId: 'task-7' },
      { index: 1, status: 'generating', attempt: 1 },
    ]
    const session = await createLiveSession(ctx, { id: SessionId('image2-recovery-shutdown'),
      meta: header('image2-recovery-shutdown'),
      seed: [jobEvent('image2/job-start', 0, generating)],
    })
    await entered.promise
    await ctx.parallel('app-boot/before-shutdown')
    expect(session.snapshotEvents().some(event => event.type === 'image2/job-end')).toBe(false)
    const last = session.snapshotEvents().findLast(event => event.type === 'image2/job-progress')
    expect(last?.type === 'image2/job-progress' && last.data.snapshot.slots[0]).toMatchObject({ status: 'generating', taskId: 'task-7' })
  })

  it('reports a completed recovery whose terminal event could not be recorded', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      if (String(input).includes('/result')) return jsonResponse({ results: [{ url: 'https://cdn.example/late.png' }] })
      return pngResponse()
    }))
    const generating = [
      { index: 0, status: 'generating', attempt: 1, taskId: 'task-7' },
      { index: 1, status: 'generating', attempt: 1 },
    ]
    const warning = vi.spyOn(ctx.logger, 'warn')
    const session = await createLiveSession(ctx, { id: SessionId('image2-recovery-write-failure'),
      meta: header('image2-recovery-write-failure'),
      seed: [jobEvent('image2/job-start', 0, generating)],
    })
    const append = session.append.bind(session)
    vi.spyOn(session, 'append').mockImplementation((type, data, ...opts) => {
      if (type === 'image2/job-end') throw new Error('recovery end write failed')
      return Reflect.apply(append, session, [type, data, ...opts]) as ReturnType<typeof session.append>
    })
    await vi.waitFor(() => { expect(warning).toHaveBeenCalled() })
    await expect(ctx.parallel('app-boot/before-shutdown')).rejects.toThrow()
  })

  it('collects a checkpointed vendor task and fails the slot that never got one', async () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = new URL(String(input))
      calls.push(`${url.pathname}${url.search}`)
      if (url.pathname === '/v1/api/result') return jsonResponse({ results: [{ url: 'https://cdn.example/late.png' }] })
      return pngResponse()
    }))
    const generating = [
      { index: 0, status: 'generating', attempt: 1, taskId: 'task-7' },
      { index: 1, status: 'generating', attempt: 1 },
    ]
    const session = await createLiveSession(ctx, { id: SessionId('image2-restored'),
      meta: header('image2-restored'),
      seed: [jobEvent('image2/job-start', 0, generating), jobEvent('image2/job-progress', 1, generating)],
    })
    await vi.waitFor(() => {
      expect(session.snapshotEvents().some(event => event.type === 'image2/job-end')).toBe(true)
    })
    const end = session.snapshotEvents().find(event => event.type === 'image2/job-end')
    const snapshot = end?.type === 'image2/job-end' ? end.data.snapshot : undefined
    expect(snapshot?.slots[0]).toMatchObject({ index: 0, status: 'succeeded' })
    expect(snapshot?.slots[0]).not.toHaveProperty('taskId')
    expect(snapshot?.slots[1]).toMatchObject({ index: 1, status: 'failed', errorSource: 'local' })
    expect(snapshot?.slots[1]?.error).toContain('接单结果未知')
    expect(snapshot).toMatchObject({ succeeded: 1, failed: 1 })
    // Collected, never re-submitted.
    expect(calls.some(call => call.endsWith('/generate'))).toBe(false)
    expect(calls).toContain('/v1/api/result?id=task-7')
    const openJobs = await ctx.sessionProjections.register(image2OpenJobsProjection)
    try {
      expect(openJobs.stateOf(session).jobs).toEqual([])
    } finally {
      await openJobs.dispose()
    }
  })

  it('leaves a job that already ended alone', async () => {
    const fetchMock = vi.fn(async () => pngResponse())
    vi.stubGlobal('fetch', fetchMock)
    const settled = [{ index: 0, status: 'failed', attempt: 1, error: 'x' }, { index: 1, status: 'failed', attempt: 1, error: 'x' }]
    const session = await createLiveSession(ctx, { id: SessionId('image2-closed'),
      meta: header('image2-closed'),
      seed: [jobEvent('image2/job-start', 0, settled), jobEvent('image2/job-end', 1, settled)],
    })
    await vi.waitFor(() => {
      expect(session.snapshotEvents().filter(event => event.type.startsWith('image2/'))).toHaveLength(2)
    })
    expect(session.snapshotEvents().filter(event => event.type.startsWith('image2/'))).toHaveLength(2)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('checkpoints the vendor task id while an async attempt polls', async () => {
    let polls = 0
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url.endsWith('/generate')) return jsonResponse({ id: 'task-9' })
      if (url.includes('/result')) {
        polls += 1
        return jsonResponse(polls < 2 ? { status: 'running' } : { results: [{ url: 'https://cdn.example/a.png' }] })
      }
      return pngResponse()
    }))
    const session = await createLiveSession(ctx, { id: SessionId('image2-task-checkpoint') })
    const result = await ctx.image2.generate({ sessionId: session.id, prompt: '一只猫', aspectRatio: '9:16', variants: 1 })
    expect(result.ok).toBe(true)
    const checkpointed = session.snapshotEvents().some(event =>
      event.type === 'image2/job-progress' && event.data.snapshot.slots[0]?.taskId === 'task-9')
    expect(checkpointed).toBe(true)
    const end = session.snapshotEvents().find(event => event.type === 'image2/job-end')
    expect(end?.type === 'image2/job-end' ? end.data.snapshot.slots[0] : undefined).not.toHaveProperty('taskId')
  })
})

describe('inspiration template usage', () => {
  const builtin = { id: 'tpl-ecommerce', origin: 'builtin' as const, name: '电商详情页' }
  const saved = { id: 'saved-1', origin: 'saved' as const, name: '我的棚拍' }

  interface UsageEntry { id: string; origin: string; name: string; count: number; updatedAt: string }

  async function usage(): Promise<{ version: number; entries: UsageEntry[] }> {
    const text = await readFile(join(root ?? '', 'storage', IMAGE_INSPIRATION_TEMPLATE_USAGE_FILE), 'utf8')
    return JSON.parse(text) as { version: number; entries: UsageEntry[] }
  }

  it('adds one built-in use when a generate is sent, including several variants', async () => {
    stubOkVendor()
    const session = await createLiveSession(ctx, { id: SessionId('image2-inspiration-builtin') })
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1',
      variants: 4,
      inspiration: builtin,
    })
    expect(result.ok).toBe(true)
    const file = await usage()
    expect(file.version).toBe(1)
    expect(file.entries).toEqual([expect.objectContaining({
      id: 'tpl-ecommerce', origin: 'builtin', name: '电商详情页', count: 1,
    })])
    const listed = await ctx.image2.list({})
    expect(listed.ok && listed.value.items[0]?.inspiration).toEqual(builtin)
  })

  it('adds one saved use and leaves a generate without a template at zero', async () => {
    stubOkVendor()
    const session = await createLiveSession(ctx, { id: SessionId('image2-inspiration-saved') })
    await ctx.image2.generate({
      sessionId: session.id, prompt: '一只猫', aspectRatio: '1:1', variants: 1,
    })
    expect((await usage()).entries).toEqual([])
    await ctx.image2.generate({
      sessionId: session.id, prompt: '一只猫', aspectRatio: '1:1', variants: 1, inspiration: saved,
    })
    expect((await usage()).entries).toEqual([expect.objectContaining({
      id: 'saved-1', origin: 'saved', name: '我的棚拍', count: 1,
    })])
  })

  it('counts a dispatched generate that the vendor rejects, and does not count slot retry', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      if (!String(input).endsWith('/generate')) return pngResponse()
      return new Response('nope', { status: 401 })
    }))
    const session = await createLiveSession(ctx, { id: SessionId('image2-inspiration-fail') })
    const failed = await ctx.image2.generate({
      sessionId: session.id, prompt: '一只猫', aspectRatio: '1:1', variants: 1, inspiration: builtin,
    })
    expect(failed.ok).toBe(true)
    if (!failed.ok) return
    expect(failed.value.snapshot.failed).toBeGreaterThan(0)
    expect((await usage()).entries[0]?.count).toBe(1)
    const retried = await ctx.image2.retrySlot({ sessionId: session.id, jobId: failed.value.jobId, index: 0 })
    expect(retried.ok).toBe(true)
    expect((await usage()).entries[0]?.count).toBe(1)
    const again = await ctx.image2.regenerate({ sessionId: session.id, jobId: failed.value.jobId })
    expect(again.ok).toBe(true)
    expect((await usage()).entries).toEqual([expect.objectContaining({ id: 'tpl-ecommerce', count: 2 })])
  })

  it('counts a reference-model generate once', async () => {
    stubOkVendor()
    const session = await createLiveSession(ctx, { id: SessionId('image2-inspiration-refs') })
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1',
      variants: 1,
      includeReferenceModels: true,
      inspiration: builtin,
    })
    expect(result.ok).toBe(true)
    expect((await usage()).entries).toEqual([expect.objectContaining({ id: 'tpl-ecommerce', count: 1 })])
  })

  it('does not call the kernel when the usage file cannot be written', async () => {
    const generate = vi.spyOn(ctx.imageGeneration, 'generate')
    const path = join(root ?? '', 'storage', IMAGE_INSPIRATION_TEMPLATE_USAGE_FILE)
    await rm(path, { force: true })
    await mkdir(path)
    const session = await createLiveSession(ctx, { id: SessionId('image2-inspiration-blocked') })
    await expect(ctx.image2.generate({
      sessionId: session.id, prompt: '一只猫', aspectRatio: '1:1', variants: 1, inspiration: builtin,
    })).rejects.toThrow()
    expect(generate).not.toHaveBeenCalled()
  })

  it('rejects an inspiration value the wire cannot name before generating', async () => {
    const generate = vi.spyOn(ctx.imageGeneration, 'generate')
    const session = await createLiveSession(ctx, { id: SessionId('image2-inspiration-invalid') })
    await expect(ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1',
      variants: 1,
      inspiration: { id: 'tpl-ecommerce', origin: 'nope' as 'builtin' },
    })).rejects.toThrow('image2: inspiration template is invalid')
    expect(generate).not.toHaveBeenCalled()
    expect((await usage()).entries).toEqual([])
  })

  it('backfills identifiable history on the next open and skips rows it cannot name', async () => {
    const session = await createLiveSession(ctx, { id: SessionId('image2-inspiration-backfill') })
    const history = ctx.storageDomain.get('image2_history')
    const templates = ctx.storageDomain.get('image2_templates')
    if (history === undefined || templates === undefined) throw new Error('Image2 domains not open')
    const prompt = IMAGE2_BUILTIN_INSPIRATION.find(item => item.id === 'tpl-ecommerce')?.prompt
    if (prompt === undefined) throw new Error('missing built-in prompt')
    const dispatched = image2HistoryItemSchema.parse({
      jobId: '00000000-0000-4000-8000-000000000091', createdAt: 1, sessionId: session.id,
      prompt, generationPrompt: prompt,
      model: { model: 'gpt-image-2.5', quality: 'standard' },
      aspectRatio: '1:1', variants: 1,
      snapshot: {
        slots: [{ index: 0, status: 'failed', attempt: 1, error: 'vendor exploded', errorSource: 'vendor' }],
        succeeded: 0, failed: 1, stopped: false, model: 'gpt-image-2.5',
      },
      references: [], favorite: false,
    })
    const unnamed = image2HistoryItemSchema.parse({
      ...dispatched,
      jobId: '00000000-0000-4000-8000-000000000092',
      prompt: '改过的提示词',
      generationPrompt: '改过的提示词',
    })
    const quota = image2HistoryItemSchema.parse({
      ...dispatched,
      jobId: '00000000-0000-4000-8000-000000000093',
      snapshot: {
        slots: [{ index: 0, status: 'failed', attempt: 0, error: '今日额度已用完（gpt-image-2.5 每天 1 张），明天重置后可继续生成' }],
        succeeded: 0, failed: 1, stopped: false, model: 'gpt-image-2.5',
      },
    })
    const quotaMarked = image2HistoryItemSchema.parse({
      ...dispatched,
      jobId: '00000000-0000-4000-8000-000000000096',
      snapshot: {
        slots: [{
          index: 0, status: 'failed', attempt: 0,
          error: '生成失败：服务商报错，请稍后再试', errorSource: 'quota',
        }],
        succeeded: 0, failed: 1, stopped: false, model: 'gpt-image-2.5',
      },
    })
    const providerText = image2HistoryItemSchema.parse({
      ...dispatched,
      jobId: '00000000-0000-4000-8000-000000000097',
      snapshot: {
        slots: [{
          index: 0, status: 'failed', attempt: 1,
          error: '生成失败：服务商报错，请稍后再试', errorSource: 'vendor',
        }],
        succeeded: 0, failed: 1, stopped: false, model: 'gpt-image-2.5',
      },
    })
    const template = image2SavedTemplateSchema.parse({
      id: '00000000-0000-4000-8000-000000000094', createdAt: 2,
      title: '我的棚拍', prompt: '只属于这个模板的提示词',
      model: { model: 'gpt-image-2.5', quality: 'standard' },
    })
    const fromSaved = image2HistoryItemSchema.parse({
      ...dispatched,
      jobId: '00000000-0000-4000-8000-000000000095',
      prompt: template.prompt,
      generationPrompt: template.prompt,
    })
    await history.table('jobs').put(dispatched.jobId, dispatched)
    await history.table('jobs').put(unnamed.jobId, unnamed)
    await history.table('jobs').put(quota.jobId, quota)
    await history.table('jobs').put(quotaMarked.jobId, quotaMarked)
    await history.table('jobs').put(providerText.jobId, providerText)
    await templates.table('templates').put(template.id, template)
    await history.table('jobs').put(fromSaved.jobId, fromSaved)
    await rm(join(root ?? '', 'storage', IMAGE_INSPIRATION_TEMPLATE_USAGE_BACKFILL_FILE), { force: true })
    await image2Fiber.dispose()
    image2Fiber = await ctx.plugin(Image2ModeService)
    const file = await usage()
    expect(file.entries).toEqual([
      expect.objectContaining({ id: 'tpl-ecommerce', origin: 'builtin', name: '电商详情页', count: 2 }),
      expect.objectContaining({ id: template.id, origin: 'saved', name: '我的棚拍', count: 1 }),
    ])
  })
})
