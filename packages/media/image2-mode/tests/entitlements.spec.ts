import { Buffer } from 'node:buffer'
/**
 * Tests for Image2's entitlement enforcement: admission in `generate`, the two
 * bypass routes through `retrySlot`, the narrowed default an omitted selection
 * resolves to, and the metering that bills committed images only.
 *
 * The composition without an entitlement policy is covered by the main suite —
 * every test there runs unrestricted, which is the proof that mounting nothing
 * changes nothing.
 */

import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { Context } from '@deepseek-ai/cordis'
import { AttachmentId, AttachmentStore } from '@deepseek-ai/dsh-attachment'
import type { ImageAttachmentRef, SaveImageAttachment, StoredImageAttachment } from '@deepseek-ai/dsh-attachment'
import EntitlementPolicyService from '@deepseek-ai/dsh-entitlement-policy'
import type { Config as EntitlementConfig } from '@deepseek-ai/dsh-entitlement-policy'
import ImageGenerationService from '@deepseek-ai/dsh-image-generation'
import { createLiveSession, MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import Image2ModeService from '../src/index.ts'
import { IMAGE2_TRANSPARENT_MODEL, IMAGE2_TRANSPARENT_TEMPLATE_ID } from '../src/types.ts'
import type { Image2ModelSelection } from '../src/types.ts'

const API_KEY_ENV = 'MONO_IMAGE_IMAGE2_ENTITLEMENT_TEST_KEY'
const BASE_URL = 'https://mono-image.example'

const contexts: Context[] = []
const roots: string[] = []

/** Minimal attachment store: the entitlement paths never inspect image bytes. */
class MemoryStore extends AttachmentStore {
  readonly imageLimits = {
    maxImageBytes: 1024 * 1024,
    maxImagesPerMessage: 8,
    maxMessageImageBytes: 1024 * 1024,
    maxImagePixels: 4096,
    maxImageDimension: 2000,
    mediaTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const,
  }

  private seq = 0

  async validateImage(_input: SaveImageAttachment): Promise<void> {}

  async saveImage(input: SaveImageAttachment): Promise<ImageAttachmentRef> {
    this.seq += 1
    return {
      attachmentId: AttachmentId(`sha256:${'ab'.repeat(31)}${String(this.seq).padStart(2, '0')}`),
      mediaType: input.mediaType,
      bytes: input.data.byteLength,
      width: 64,
      height: 64,
      ...input.name === undefined ? {} : { name: input.name },
    }
  }

  async readImage(requested: ImageAttachmentRef, _signal?: AbortSignal): Promise<StoredImageAttachment> {
    return { data: new Uint8Array([1, 2, 3]), ref: requested }
  }
}

const jsonResponse = (value: unknown): Response =>
  new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } })

const pngResponse = (): Response =>
  new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/png' } })

/** Every vendor call succeeds, so a refusal in these tests is always ours. */
function stubVendorSuccess(): void {
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL) =>
    String(input).endsWith('/generate')
      ? jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
      : pngResponse()))
}

async function mount(entitlements?: Partial<EntitlementConfig>, sharedRoot?: string): Promise<Context> {
  const root = sharedRoot ?? await mkdtemp(join(tmpdir(), 'dsh-image2-entitlement-'))
  if (sharedRoot === undefined) roots.push(root)
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SessionStore)
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(Storage)
  await ctx.plugin(StorageJson, { root: join(root, 'storage') })
  await ctx.plugin(StorageDomain, { backend: 'json' })
  await ctx.plugin(MemoryStore)
  await ctx.plugin(ImageGenerationService, {
    baseUrl: BASE_URL,
    apiKeyEnv: API_KEY_ENV,
    pollIntervalMs: 1,
    nanoAlphaProvider: 'grsai',
  })
  if (entitlements !== undefined) {
    await ctx.plugin(EntitlementPolicyService, { resetTimezone: 'Asia/Shanghai', ...entitlements })
  }
  await ctx.plugin(Image2ModeService)
  process.env[API_KEY_ENV] = 'sk-test'
  return ctx
}

beforeEach(() => { stubVendorSuccess() })

afterEach(async () => {
  vi.unstubAllGlobals()
  await Promise.all(contexts.splice(0).map(item => item.fiber.dispose()))
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

describe('generate admission', () => {
  it('recovers an accepted task after restart without a session or a second charge', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-image2-recover-meter-'))
    roots.push(root)
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/generate')) return jsonResponse({ id: 'recover-once' })
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => { reject(new Error('stopped')) }, { once: true })
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    const limits = { dailyLimits: { 'image2.model': { 'gpt-image-2.5': 5 } } }
    const first = await mount(limits, root)
    const session = await createLiveSession(first, { id: SessionId('recover-without-session') })
    const started = await first.image2.generate({ sessionId: session.id, prompt: '猫', aspectRatio: '1:1', variants: 1, returnOnStart: true })
    if (!started.ok) throw new Error('job was not started')
    await vi.waitFor(async () => {
      const history = await first.image2.list({})
      expect(history.ok && history.value.items[0]?.snapshot.slots[0]?.taskId).toBe('recover-once')
    })
    await first.parallel('app-boot/before-shutdown')
    await first.fiber.dispose()
    contexts.splice(contexts.indexOf(first), 1)

    const recoveredFetch = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/result')) return jsonResponse({ status: 'succeeded', results: [{ url: 'https://cdn.example/recovered.png' }] })
      return pngResponse()
    })
    vi.stubGlobal('fetch', recoveredFetch)
    const second = await mount(limits, root)
    await vi.waitFor(async () => {
      const history = await second.image2.list({})
      expect(history.ok && history.value.items[0]?.snapshot.slots[0]?.status).toBe('succeeded')
      expect(second.entitlementPolicy.remainingOf({ key: 'image2.model', value: 'gpt-image-2.5' })).toBe(4)
    })
    expect(recoveredFetch.mock.calls.some(([url]) => String(url).includes('/generate'))).toBe(false)
    await second.fiber.dispose()
    contexts.splice(contexts.indexOf(second), 1)

    const third = await mount(limits, root)
    third.on('session/flush', async () => {}, { global: true })
    await createLiveSession(third, { id: SessionId('recover-without-session') })
    await vi.waitFor(async () => {
      const history = await third.image2.list({})
      expect(history.ok && history.value.items[0]?.needsSessionSync).toBeUndefined()
      expect(third.entitlementPolicy.remainingOf({ key: 'image2.model', value: 'gpt-image-2.5' })).toBe(4)
    })
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('/generate'))).toHaveLength(1)
  })

  it('does not charge an output twice when a metering acknowledgement is lost', async () => {
    const ctx = await mount({ dailyLimits: { 'image2.model': { 'gpt-image-2.5': 5 } } })
    const commit = ctx.entitlementPolicy.consumeOnce.bind(ctx.entitlementPolicy)
    let first = true
    const consumeOnce = vi.spyOn(ctx.entitlementPolicy, 'consumeOnce').mockImplementation(async (...args) => {
      const applied = await commit(...args)
      if (first) { first = false; throw new Error('acknowledgement lost') }
      return applied
    })
    const session = await createLiveSession(ctx, { id: SessionId('meter-ack-lost') })
    const generated = await ctx.image2.generate({ sessionId: session.id, prompt: '猫', aspectRatio: '1:1', variants: 1 })
    expect(generated.ok && generated.value.snapshot.succeeded).toBe(1)
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.model', value: 'gpt-image-2.5' })).toBe(4)
    expect(consumeOnce).toHaveBeenCalledTimes(2)
  })

  it('scopes the default 4K transparent route to its built-in template and meters committed outputs', async () => {
    const ctx = await mount({
      allow: { 'image2.model': ['gpt-image-2.5'], 'image2.hdSize': [] },
      dailyLimits: { 'image2.model': { 'nano-banana-3': 1, 'gpt-image-2.5': 5 }, 'image2.hdSize': { '4K': 1 } },
    })
    const session = await createLiveSession(ctx, { id: SessionId('e-transparent-template') })
    const png = await sharp(Buffer.from([180, 0, 0, 255, 0, 0, 0, 0]), {
      raw: { width: 2, height: 1, channels: 4 },
    }).png().toBuffer()
    const fetch = vi.fn(async (_url: URL, _init: RequestInit) => jsonResponse({
      candidates: [{ finishReason: 'STOP', content: {
        parts: [{ inlineData: { mimeType: 'image/png', data: png.toString('base64') } }],
      } }],
    }))
    vi.stubGlobal('fetch', fetch)

    const request = {
      sessionId: session.id, prompt: '一顶红帽', aspectRatio: '1:1' as const, variants: 1 as const,
    }
    const inspiration = { id: IMAGE2_TRANSPARENT_TEMPLATE_ID, origin: 'builtin' as const }
    await expect(ctx.image2.generate({ ...request, model: IMAGE2_TRANSPARENT_MODEL })).rejects.toThrow(/image2\.model/)
    await expect(ctx.image2.generate({
      ...request, model: IMAGE2_TRANSPARENT_MODEL, inspiration: { ...inspiration, origin: 'saved' },
    })).rejects.toThrow(/image2\.model/)
    expect(fetch).not.toHaveBeenCalled()

    const result = await ctx.image2.generate({
      ...request,
      inspiration,
      model: { model: 'nano-banana-3', quality: 'hd', size: '2K' },
      includeReferenceModels: true,
      referenceModels: ['gpt-image-2.5'],
    })
    expect(result.ok && result.value.snapshot).toMatchObject({
      model: 'nano-banana-3', imageSize: '4K', succeeded: 1,
      slots: [{ status: 'succeeded', image: { mediaType: 'image/png' } }],
    })
    expect(result.ok && result.value.snapshot.referenceModels).toBeUndefined()
    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, init] = fetch.mock.calls[0]!
    expect(url.pathname).toMatch(/:generateContent$/)
    const body = init?.body
    if (typeof body !== 'string') throw new Error('expected a JSON request body')
    expect(JSON.parse(body)).toMatchObject({
      generationConfig: {
        imageConfig: { imageSize: '4K', background: 'TRANSPARENT', imageOutputOptions: { mimeType: 'image/png' } },
      },
    })
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.model', value: 'nano-banana-3' })).toBe(0)
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.hdSize', value: '4K' })).toBe(0)
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.model', value: 'gpt-image-2.5' })).toBe(5)
    const exhausted = await ctx.image2.generate({ ...request, inspiration })
    expect(exhausted.ok && exhausted.value.snapshot).toMatchObject({ failed: 1, succeeded: 0 })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('applies ordinary 4K permissions to the template when another model is selected', async () => {
    const ctx = await mount({
      allow: { 'image2.model': ['gpt-image-2.5-sunburst'], 'image2.hdSize': ['2K'] },
    })
    const session = await createLiveSession(ctx, { id: SessionId('e-transparent-alternate') })
    await expect(ctx.image2.generate({
      sessionId: session.id, prompt: '一顶红帽', aspectRatio: '1:1', variants: 1,
      inspiration: { id: IMAGE2_TRANSPARENT_TEMPLATE_ID, origin: 'builtin' },
      model: { model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '2K' },
    })).rejects.toThrow(/image2\.hdSize/)
  })

  it('omits disallowed references before opening results while retaining allowed references', async () => {
    const ctx = await mount({ allow: {
      'image2.referenceModel': ['gpt-image-2', 'gpt-image-2.5', 'nano-banana-2.1', 'nano-banana-3'],
      'image2.hdSize': ['1K', '4K'],
    } })
    const session = await createLiveSession(ctx, { id: SessionId('e-reference-subset') })
    const result = await ctx.image2.generate({
      sessionId: session.id, prompt: '一只猫', aspectRatio: '1:1', variants: 1,
      model: { model: 'gpt-image-2.6', quality: 'hd', size: '1K' },
      includeReferenceModels: true,
      referenceModels: ['gpt-image-2', 'gpt-image-2.5', 'nano-banana-fast', 'nano-banana-2.1', 'nano-banana-3'],
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.snapshot.referenceModels?.map(item => item.model)).toEqual(['gpt-image-2.5'])
  })

  it('refuses a model this account may not run', async () => {
    const ctx = await mount({ allow: { 'image2.model': ['gpt-image-2.6'] } })
    const session = await createLiveSession(ctx, { id: SessionId('e-model') })
    await expect(ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1',
      variants: 1,
      model: { model: 'gpt-image-2.6-sunburst', quality: 'hd', size: '4K' },
    })).rejects.toThrow(/image2\.model/)
  })

  it('refuses GPT Image 2.6 at 1K when this account may not use that size', async () => {
    const ctx = await mount({ allow: { 'image2.model': ['gpt-image-2.6'], 'image2.hdSize': ['2K', '4K'] } })
    const session = await createLiveSession(ctx, { id: SessionId('e-gpt-26-size') })
    await expect(ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1',
      variants: 1,
      model: { model: 'gpt-image-2.6', quality: 'hd', size: '1K' },
    })).rejects.toThrow(/image2\.hdSize/)
  })

  it('admits GPT Image 2.6 when the account permits the model and 1K', async () => {
    const ctx = await mount({ allow: { 'image2.model': ['gpt-image-2.6'], 'image2.hdSize': ['1K'] } })
    const session = await createLiveSession(ctx, { id: SessionId('e-gpt-26-ok') })
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1',
      variants: 1,
      model: { model: 'gpt-image-2.6', quality: 'hd', size: '1K' },
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.snapshot).toMatchObject({ model: 'gpt-image-2.6', imageSize: '1K' })
  })

  it.each(['gpt-image-2.5-sunburst', 'gpt-image-2.6-sunburst'] as const)(
    'refuses 1K for %s even when that size is entitled, and admits 2K only with the model',
    async (model) => {
      const oneK = await mount({ allow: { 'image2.model': [model], 'image2.hdSize': ['1K', '2K', '4K'] } })
      const oneKSession = await createLiveSession(oneK, { id: SessionId(`e-${model}-1k`) })
      await expect(oneK.image2.generate({
        sessionId: oneKSession.id,
        prompt: '一只猫',
        aspectRatio: '1:1',
        variants: 1,
        model: { model, quality: 'hd', size: '1K' },
      })).rejects.toThrow(/supported model\/quality pair/)
      const denied = await mount({ allow: { 'image2.model': [model], 'image2.hdSize': ['4K'] } })
      const deniedSession = await createLiveSession(denied, { id: SessionId(`e-${model}-size`) })
      await expect(denied.image2.generate({
        sessionId: deniedSession.id,
        prompt: '一只猫',
        aspectRatio: '1:1',
        variants: 1,
        model: { model, quality: 'hd', size: '2K' },
      })).rejects.toThrow(/image2\.hdSize/)
      const noModel = await mount({ allow: { 'image2.model': ['gpt-image-2.6'], 'image2.hdSize': ['2K'] } })
      const noModelSession = await createLiveSession(noModel, { id: SessionId(`e-${model}-model`) })
      await expect(noModel.image2.generate({
        sessionId: noModelSession.id,
        prompt: '一只猫',
        aspectRatio: '1:1',
        variants: 1,
        model: { model, quality: 'hd', size: '2K' },
      })).rejects.toThrow(/image2\.model/)
      const ctx = await mount({ allow: { 'image2.model': [model], 'image2.hdSize': ['1K', '2K'] } })
      const session = await createLiveSession(ctx, { id: SessionId(`e-${model}-ok`) })
      const result = await ctx.image2.generate({
        sessionId: session.id,
        prompt: '一只猫',
        aspectRatio: '1:1',
        variants: 1,
        model: { model, quality: 'hd', size: '2K' },
      })
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.value.snapshot).toMatchObject({ model, imageSize: '2K' })
    },
  )

  it.each(['gpt-image-2.5-sunburst', 'gpt-image-2.6-sunburst'] as const)(
    'defaults an omitted selection to %s at 2K when that is the only runnable model',
    async (model) => {
      const ctx = await mount({ allow: { 'image2.model': [model], 'image2.hdSize': ['1K', '2K', '4K'] } })
      const session = await createLiveSession(ctx, { id: SessionId(`e-${model}-default`) })
      const result = await ctx.image2.generate({
        sessionId: session.id,
        prompt: '一只猫',
        aspectRatio: '1:1',
        variants: 1,
      })
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.value.snapshot).toMatchObject({ model, imageSize: '2K' })
    },
  )

  it('refuses a high-definition tier this account may not run', async () => {
    const ctx = await mount({ allow: { 'image2.hdSize': ['2K'] } })
    const session = await createLiveSession(ctx, { id: SessionId('e-hd') })
    await expect(ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1',
      variants: 1,
      model: { model: 'gpt-image-2.6-sunburst', quality: 'hd', size: '4K', effort: 'high' },
    })).rejects.toThrow(/image2\.hdSize/)
  })

  it('refuses more parallel slots than this account may open', async () => {
    const ctx = await mount({ allow: { 'image2.variants': [1, 2] } })
    const session = await createLiveSession(ctx, { id: SessionId('e-variants') })
    await expect(ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1',
      variants: 8,
    })).rejects.toThrow(/8 images per run/)
  })

  it('opens one slot per source image even when that count is not a permitted menu choice', async () => {
    const ctx = await mount({ allow: { 'image2.variants': [1, 2] } })
    const spy = vi.spyOn(ctx.imageGeneration, 'generate').mockReturnValueOnce({
      result: Promise.resolve({
        slots: [0, 1, 2].map(index => ({ index, status: 'succeeded' as const, attempt: 1 })),
        succeeded: 3,
        failed: 0,
        stopped: false,
        model: 'gpt-image-2.6',
      }),
      cancel() {},
    })
    const session = await createLiveSession(ctx, { id: SessionId('e-each-image') })
    const images = [0, 1, 2].map(index => ({
      attachmentId: AttachmentId(`sha256:${String(index).padEnd(64, 'c').slice(0, 64)}`),
      mediaType: 'image/png' as const,
      bytes: 3,
      width: 8,
      height: 8,
    }))
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '换不同的背景',
      aspectRatio: '1:1',
      variants: 1,
      images,
    })
    expect(result.ok).toBe(true)
    expect((spy.mock.calls[0]?.[0] as { variants: number }).variants).toBe(3)
  })

  it('admits a permitted selection', async () => {
    const ctx = await mount({ allow: { 'image2.model': ['gpt-image-2.6'] } })
    const session = await createLiveSession(ctx, { id: SessionId('e-ok') })
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1',
      variants: 1,
      model: { model: 'gpt-image-2.6', quality: 'hd', size: '1K' },
    })
    expect(result.ok).toBe(true)
  })
})

describe('narrowed default', () => {
  it('resolves an omitted selection to one this account may actually run', async () => {
    const ctx = await mount({
      allow: { 'image2.model': ['gpt-image-2.6'], 'image2.hdSize': ['1K'] },
    })
    const session = await createLiveSession(ctx, { id: SessionId('e-default') })
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1',
      variants: 1,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const listed = await ctx.image2.list({})
    expect(listed.ok).toBe(true)
    if (!listed.ok) return
    expect(listed.value.items[0]?.model).toEqual({ model: 'gpt-image-2.6', quality: 'hd', size: '1K' })
  })

  it('resolves an omitted selection to an HD route when the permitted model has no standard tier', async () => {
    const ctx = await mount({
      allow: { 'image2.model': ['gpt-image-2.6-sunburst'], 'image2.hdSize': ['4K'] },
    })
    const session = await createLiveSession(ctx, { id: SessionId('e-default-hd') })
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1',
      variants: 1,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const listed = await ctx.image2.list({})
    expect(listed.ok).toBe(true)
    if (!listed.ok) return
    expect(listed.value.items[0]?.model).toEqual({ model: 'gpt-image-2.6-sunburst', quality: 'hd', size: '4K' })
  })

  it('uses a permitted 4K model when the other permitted model needs 1K', async () => {
    const ctx = await mount({
      allow: { 'image2.model': ['gpt-image-2.6', 'gpt-image-2.6-sunburst'], 'image2.hdSize': ['4K'] },
    })
    const session = await createLiveSession(ctx, { id: SessionId('e-default-skip') })
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1',
      variants: 1,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const listed = await ctx.image2.list({})
    expect(listed.ok).toBe(true)
    if (!listed.ok) return
    expect(listed.value.items[0]?.model).toEqual({ model: 'gpt-image-2.6-sunburst', quality: 'hd', size: '4K' })
  })

  it('fails loudly when no model is permitted at all', async () => {
    const ctx = await mount({ allow: { 'image2.model': [] } })
    const session = await createLiveSession(ctx, { id: SessionId('e-none') })
    await expect(ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1',
      variants: 1,
    })).rejects.toThrow(/no image model available/)
  })
})

describe('retrySlot is not a bypass', () => {
  /** Run one job that succeeds, then widen nothing and retry its slot. */
  async function jobOn(ctx: Context, sessionName: string, model: Image2ModelSelection = {
    model: 'gpt-image-2.6', quality: 'hd', size: '1K',
  }) {
    const session = await createLiveSession(ctx, { id: SessionId(sessionName) })
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1',
      variants: 1,
      model,
    })
    if (!result.ok) throw new Error('setup generate failed')
    return { session, jobId: result.value.jobId }
  }

  it('refuses an override naming a model this account may not run', async () => {
    const ctx = await mount({ allow: { 'image2.model': ['gpt-image-2.6'] } })
    const { session, jobId } = await jobOn(ctx, 'e-retry-override')
    await expect(ctx.image2.retrySlot({
      sessionId: session.id,
      jobId,
      index: 0,
      model: { model: 'gpt-image-2.6-sunburst', quality: 'hd', size: '4K' },
    })).rejects.toThrow(/image2\.model/)
  })

  it('refuses a plain replay of a history row this account may no longer run', async () => {
    // The row is written while the model is permitted, then the tenant is
    // downgraded. The second composition shares the first's storage root, so
    // it reopens the SAME history row — which is exactly what the gateway does
    // when a role change relaunches a tenant backend over its own DSH_HOME.
    const root = await mkdtemp(join(tmpdir(), 'dsh-image2-entitlement-'))
    roots.push(root)
    const permitted = await mount({
      allow: { 'image2.model': ['gpt-image-2.6-sunburst'], 'image2.hdSize': ['4K'] },
    }, root)
    const { jobId } = await jobOn(permitted, 'e-retry-replay', {
      model: 'gpt-image-2.6-sunburst', quality: 'hd', size: '4K', effort: 'high',
    })
    await permitted.fiber.dispose()
    contexts.splice(contexts.indexOf(permitted), 1)

    const downgraded = await mount({ allow: { 'image2.model': ['gpt-image-2.6'] } }, root)
    const session = await createLiveSession(downgraded, { id: SessionId('e-retry-downgraded') })
    // No override: the retry inherits the row's own sunburst/4K, which
    // this composition no longer permits.
    await expect(downgraded.image2.retrySlot({ sessionId: session.id, jobId, index: 0 }))
      .rejects.toThrow(/image2\.model/)
  })
})

describe('reference-model entitlement and usage', () => {
  it('omits every unauthorized reference call even when a direct caller opts in', async () => {
    const ctx = await mount({ allow: { 'image2.referenceModel': [] } })
    const session = await createLiveSession(ctx, { id: SessionId('e-reference-all-denied') })
    const result = await ctx.image2.generate({
      sessionId: session.id, prompt: '普通生图', aspectRatio: '1:1', variants: 1,
      model: { model: 'gpt-image-2.6', quality: 'hd', size: '1K' }, includeReferenceModels: true,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.snapshot.succeeded).toBe(1)
    expect(result.value.snapshot.referenceModels).toEqual([])
    const vendorRequests = vi.mocked(fetch).mock.calls
      .filter(([url]) => typeof url === 'string' && url.endsWith('/generate'))
    expect(vendorRequests).toHaveLength(1)
    expect(vendorRequests[0]?.[1]?.body).toEqual(expect.stringContaining('"model":"gpt-image-2.6"'))
  })

  it('omits unauthorized swapped references without substituting the primary model', async () => {
    const ctx = await mount({
      allow: { 'image2.referenceModel': ['gpt-image-2', 'nano-banana-fast', 'nano-banana-2-lite', 'nano-banana-2'] },
    })
    const session = await createLiveSession(ctx, { id: SessionId('e-reference-swapped-denied') })
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '桌上的蓝色花瓶',
      aspectRatio: '4:3',
      variants: 1,
      model: { model: 'gpt-image-2.5', quality: 'standard' },
      includeReferenceModels: true,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.snapshot.succeeded).toBe(1)
    expect(result.value.snapshot.referenceModels?.map(item => [item.model, item.status])).toEqual([
      ['nano-banana-fast', 'succeeded'],
      ['nano-banana-2-lite', 'succeeded'],
    ])
  })

  it.each(['gpt-image-2.5', 'gpt-image-2.6'] as const)('charges the opposite GPT reference once when the primary is %s', async (primary) => {
    const ctx = await mount({
      dailyLimits: {
        'image2.referenceModel': {
          'gpt-image-2': 1,
          'gpt-image-2.5': 1,
          'gpt-image-2.6': 1,
          'nano-banana-fast': 1,
          'nano-banana-2-lite': 1,
          'nano-banana-2': 1,
          'nano-banana-2.1': 1,
          'nano-banana-3': 1,
        },
        'image2.hdSize': { '1K': 2, '2K': 2, '4K': 1 },
      },
    })
    const session = await createLiveSession(ctx, { id: SessionId('e-reference-metered') })
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '桌上的蓝色花瓶',
      aspectRatio: '4:3',
      variants: 2,
      model: primary === 'gpt-image-2.5'
        ? { model: primary, quality: 'standard' }
        : { model: primary, quality: 'hd', size: '1K' },
      includeReferenceModels: true,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.snapshot.succeeded).toBe(2)
    expect(result.value.snapshot.referenceModels?.map(item => item.status)).toEqual(Array(5).fill('succeeded'))
    const reference = primary === 'gpt-image-2.5' ? 'gpt-image-2.6' : 'gpt-image-2.5'
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.referenceModel', value: primary })).toBe(1)
    for (const model of [reference, 'nano-banana-fast', 'nano-banana-2-lite', 'nano-banana-3'] as const) {
      expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.referenceModel', value: model })).toBe(0)
    }
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.referenceModel', value: 'gpt-image-2' })).toBe(1)
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.referenceModel', value: 'nano-banana-2' })).toBe(1)
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.referenceModel', value: 'nano-banana-2.1' })).toBe(0)
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.hdSize', value: '4K' })).toBe(1)
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.hdSize', value: '2K' })).toBe(0)
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.hdSize', value: '1K' })).toBe(primary === 'gpt-image-2.5' ? 1 : 0)
  })

  it('omits unauthorized references and fails authorized references with exhausted 2K quota', async () => {
    const ctx = await mount({
      allow: {
        'image2.referenceModel': ['gpt-image-2.5', 'nano-banana-2-lite', 'nano-banana-2', 'nano-banana-2.1', 'nano-banana-3'],
      },
      dailyLimits: { 'image2.hdSize': { '2K': 0, '4K': 0 } },
    })
    const bodies: Record<string, unknown>[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: { body?: string }) => {
      if (!String(input).endsWith('/generate')) return pngResponse()
      bodies.push(JSON.parse(init?.body ?? '{}') as Record<string, unknown>)
      return jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
    }))
    const session = await createLiveSession(ctx, { id: SessionId('e-reference-narrowed') })
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '林间小屋',
      aspectRatio: '1:1',
      variants: 1,
      model: { model: 'gpt-image-2.6', quality: 'hd', size: '1K' },
      includeReferenceModels: true,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.snapshot.slots[0]?.status).toBe('succeeded')
    expect(result.value.snapshot.referenceModels?.map(item => [item.model, item.status])).toEqual([
      ['gpt-image-2.5', 'succeeded'],
      ['nano-banana-2-lite', 'succeeded'],
      ['nano-banana-2.1', 'failed'],
      ['nano-banana-3', 'failed'],
    ])
    expect(bodies.map(body => body.model).sort()).toEqual([
      'gpt-image-2.5', 'gpt-image-2.6', 'nano-banana-2-lite',
    ].sort())
    expect(result.value.snapshot.referenceModels?.[2]).toMatchObject({
      model: 'nano-banana-2.1', status: 'failed', errorSource: 'quota',
    })
    expect(result.value.snapshot.referenceModels?.[2]?.error).toBe('生成失败：服务商报错，请稍后再试')
    expect(result.value.snapshot.referenceModels?.[2]?.error).not.toMatch(/\d/)
    expect(result.value.snapshot.referenceModels?.[2]).not.toHaveProperty('limit')
    expect(result.value.snapshot.referenceModels?.[2]).not.toHaveProperty('remaining')
    const end = session.snapshotEvents().findLast(event => event.type === 'image2/job-end')
    expect(result.value.snapshot.referenceModels?.[3]).toMatchObject({
      model: 'nano-banana-3', status: 'failed', errorSource: 'quota',
    })
    const eventReferences = end?.type === 'image2/job-end' ? end.data.snapshot.referenceModelsV5 : undefined
    expect(eventReferences?.find(item => item.model === 'nano-banana-3')).toMatchObject({ status: 'failed' })
    expect(eventReferences?.find(item => item.model === 'nano-banana-3')).not.toHaveProperty('errorSource')
  })

  it('assigns the remaining 2K quota to one reference when two need it', async () => {
    const ctx = await mount({
      allow: { 'image2.referenceModel': ['nano-banana-2.1', 'nano-banana-3'] },
      dailyLimits: { 'image2.hdSize': { '2K': 1 } },
    })
    const session = await createLiveSession(ctx, { id: SessionId('e-reference-shared-2k-quota') })
    const result = await ctx.image2.generate({
      sessionId: session.id, prompt: '林间小屋', aspectRatio: '1:1', variants: 1, includeReferenceModels: true,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.snapshot.succeeded).toBe(1)
    expect(result.value.snapshot.referenceModels).toMatchObject([
      { model: 'nano-banana-2.1', status: 'succeeded' },
      { model: 'nano-banana-3', status: 'failed', errorSource: 'quota' },
    ])
    const requests = vi.mocked(fetch).mock.calls
      .filter(([url]) => typeof url === 'string' && url.endsWith('/generate'))
      .map(([, init]) => {
        const body = init?.body
        if (typeof body !== 'string') throw new TypeError('generate request body is not a string')
        return JSON.parse(body) as { model: string }
      })
    expect(requests.map(body => body.model).sort()).toEqual(['gpt-image-2.5', 'nano-banana-2.1'])
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.hdSize', value: '2K' })).toBe(0)
  })

  it('charges a legacy Nano Banana 2.1 standard request as HD 2K', async () => {
    const ctx = await mount({
      dailyLimits: {
        'image2.model': { 'nano-banana-2.1': 3 },
        'image2.hdSize': { '2K': 2, '4K': 1 },
      },
    })
    const session = await createLiveSession(ctx, { id: SessionId('e-nano-banana-21-charges') })
    const standard = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '窗边的白瓷杯',
      aspectRatio: '1:1',
      variants: 1,
      model: { model: 'nano-banana-2.1', quality: 'standard' },
    })
    expect(standard.ok).toBe(true)
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.model', value: 'nano-banana-2.1' })).toBe(2)
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.hdSize', value: '2K' })).toBe(1)
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.hdSize', value: '4K' })).toBe(1)
    const hd2k = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '窗边的白瓷杯',
      aspectRatio: '1:1',
      variants: 1,
      model: { model: 'nano-banana-2.1', quality: 'hd', size: '2K' },
    })
    expect(hd2k.ok).toBe(true)
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.model', value: 'nano-banana-2.1' })).toBe(1)
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.hdSize', value: '2K' })).toBe(0)
    const hd4k = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '窗边的白瓷杯',
      aspectRatio: '1:1',
      variants: 1,
      model: { model: 'nano-banana-2.1', quality: 'hd', size: '4K' },
    })
    expect(hd4k.ok).toBe(true)
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.model', value: 'nano-banana-2.1' })).toBe(0)
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.hdSize', value: '4K' })).toBe(0)
  })
})

describe('daily quota', () => {
  it('bills committed images, not requested ones', async () => {
    const ctx = await mount({ dailyLimits: { 'image2.model': { 'gpt-image-2.6': 10 } } })
    const session = await createLiveSession(ctx, { id: SessionId('e-quota-commit') })
    await ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1',
      variants: 1,
      model: { model: 'gpt-image-2.6', quality: 'hd', size: '1K' },
    })
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.model', value: 'gpt-image-2.6' })).toBe(9)
  })

  it('does not count an inspiration template when quota refuses the generate', async () => {
    const ctx = await mount({ dailyLimits: { 'image2.model': { 'gpt-image-2.6': 1 } } })
    const session = await createLiveSession(ctx, { id: SessionId('e-quota-inspiration') })
    const request = {
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1' as const,
      variants: 1 as const,
      model: { model: 'gpt-image-2.6' as const, quality: 'hd' as const, size: '1K' as const },
      inspiration: { id: 'tpl-ecommerce', origin: 'builtin' as const, name: '电商详情页' },
    }
    const first = await ctx.image2.generate(request)
    expect(first.ok).toBe(true)
    const second = await ctx.image2.generate(request)
    expect(second.ok).toBe(true)
    if (!second.ok) return
    expect(second.value.snapshot.slots[0]?.error).toBe('生成失败：服务商报错，请稍后再试')
    expect(second.value.snapshot.slots[0]?.error).not.toMatch(/\d/)
    expect(second.value.snapshot.slots[0]?.error).not.toContain('额度')
    expect(second.value.snapshot.slots[0]?.errorSource).toBe('quota')
    const directory = ctx.storage.backend.get('json').root
    if (directory === undefined) throw new Error('json storage root missing')
    const file = JSON.parse(await readFile(join(directory, 'image_inspiration_template_usage.json'), 'utf8')) as {
      entries: { count: number }[]
    }
    expect(file.entries).toEqual([expect.objectContaining({ id: 'tpl-ecommerce', origin: 'builtin', count: 1 })])
  })

  it('renders a spent limit as failed slots rather than throwing', async () => {
    const ctx = await mount({ dailyLimits: { 'image2.model': { 'gpt-image-2.6': 1 } } })
    const session = await createLiveSession(ctx, { id: SessionId('e-quota-spent') })
    const request = {
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1' as const,
      variants: 1 as const,
      model: { model: 'gpt-image-2.6' as const, quality: 'hd' as const, size: '1K' as const },
    }
    const first = await ctx.image2.generate(request)
    expect(first.ok).toBe(true)
    const second = await ctx.image2.generate(request)
    expect(second.ok).toBe(true)
    if (!second.ok) return
    expect(second.value.snapshot.failed).toBe(1)
    expect(second.value.snapshot.succeeded).toBe(0)
    const slot = second.value.snapshot.slots[0]
    expect(slot?.status).toBe('failed')
    expect(slot).not.toHaveProperty('errorDetail')
    expect(slot).not.toHaveProperty('limit')
    expect(slot).not.toHaveProperty('remaining')
    expect(slot?.errorSource).toBe('quota')
    expect(slot?.error).toBe('生成失败：服务商报错，请稍后再试')
    expect(slot?.error).not.toMatch(/\d/)
    expect(slot?.error).not.toContain('额度')
    const end = session.snapshotEvents().findLast(event => event.type === 'image2/job-end')
    expect(end?.type).toBe('image2/job-end')
    if (end?.type === 'image2/job-end') {
      expect(end.data.snapshot.slots[0]).not.toHaveProperty('errorSource')
      expect(end.data.snapshot.slots[0]?.error).toBe('生成失败：服务商报错，请稍后再试')
      expect(JSON.stringify(end.data.snapshot.slots[0])).not.toContain('quota')
    }
    const listed = await ctx.image2.list({})
    expect(listed.ok).toBe(true)
    if (!listed.ok) return
    const row = listed.value.items.find(item => item.jobId === second.value.jobId)
    expect(row?.snapshot.slots[0]?.errorSource).toBe('quota')
    expect(row?.snapshot.slots[0]?.error).not.toMatch(/\d/)
    expect(row?.snapshot.slots[0]).not.toHaveProperty('limit')
    expect(row?.snapshot.slots[0]).not.toHaveProperty('remaining')
  })

  it('refuses the whole run when the balance cannot cover every slot', async () => {
    const ctx = await mount({ dailyLimits: { 'image2.model': { 'gpt-image-2.6': 1 } } })
    const session = await createLiveSession(ctx, { id: SessionId('e-quota-partial') })
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1',
      variants: 2,
      model: { model: 'gpt-image-2.6', quality: 'hd', size: '1K' },
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.snapshot.failed).toBe(2)
    expect(result.value.snapshot.slots[0]?.error).toBe('生成失败：服务商报错，请稍后再试')
    expect(result.value.snapshot.slots[0]?.error).not.toMatch(/\d/)
    expect(result.value.snapshot.slots[0]?.error).not.toContain('额度')
    expect(result.value.snapshot.slots[0]?.errorSource).toBe('quota')
    expect(result.value.snapshot.slots[1]?.errorSource).toBe('quota')
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.model', value: 'gpt-image-2.6' })).toBe(1)
  })

  it('renders a spent HD-size limit as a failed slot carrying the resolved size', async () => {
    const ctx = await mount({ dailyLimits: { 'image2.hdSize': { '4K': 1 } } })
    const session = await createLiveSession(ctx, { id: SessionId('e-quota-hd') })
    const request = {
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1' as const,
      variants: 1 as const,
      model: { model: 'gpt-image-2.6-sunburst' as const, quality: 'hd' as const, size: '4K' as const, effort: 'high' as const },
    }
    const first = await ctx.image2.generate(request)
    expect(first.ok).toBe(true)
    const second = await ctx.image2.generate(request)
    expect(second.ok).toBe(true)
    if (!second.ok) return
    expect(second.value.snapshot.slots[0]?.status).toBe('failed')
    expect(second.value.snapshot.slots[0]?.error).toBe('生成失败：服务商报错，请稍后再试')
    expect(second.value.snapshot.slots[0]?.error).not.toMatch(/\d/)
    expect(second.value.snapshot.slots[0]?.errorSource).toBe('quota')
    expect(second.value.snapshot.imageSize).toBe('4K')
  })

  it('refuses a retrySlot once the balance the original run spent is gone', async () => {
    const ctx = await mount({ dailyLimits: { 'image2.model': { 'gpt-image-2.6': 1 } } })
    const session = await createLiveSession(ctx, { id: SessionId('e-quota-retry') })
    const request = {
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1' as const,
      variants: 1 as const,
      model: { model: 'gpt-image-2.6' as const, quality: 'hd' as const, size: '1K' as const },
    }
    const generated = await ctx.image2.generate(request)
    expect(generated.ok).toBe(true)
    if (!generated.ok) return
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.model', value: 'gpt-image-2.6' })).toBe(0)

    // No override: the retry re-judges the row's own model against the
    // balance the first run already spent, which is now exhausted.
    const retried = await ctx.image2.retrySlot({ sessionId: session.id, jobId: generated.value.jobId, index: 0 })
    expect(retried.ok).toBe(true)
    if (!retried.ok) return
    const slot = retried.value.snapshot.slots[0]
    expect(slot?.status).toBe('failed')
    expect(slot?.error).toBe('生成失败：服务商报错，请稍后再试')
    expect(slot?.error).not.toMatch(/\d/)
    expect(slot?.errorSource).toBe('quota')
  })
})
