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
import { Context } from '@deepseek-ai/cordis'
import { AttachmentId, AttachmentStore } from '@deepseek-ai/dsh-attachment'
import type { ImageAttachmentRef, SaveImageAttachment, StoredImageAttachment } from '@deepseek-ai/dsh-attachment'
import EntitlementPolicyService from '@deepseek-ai/dsh-entitlement-policy'
import type { Config as EntitlementConfig } from '@deepseek-ai/dsh-entitlement-policy'
import ImageGenerationService from '@deepseek-ai/dsh-image-generation'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import Image2ModeService from '../src/index.ts'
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
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(Storage)
  await ctx.plugin(StorageJson, { root: join(root, 'storage') })
  await ctx.plugin(StorageDomain, { backend: 'json' })
  await ctx.plugin(MemoryStore)
  await ctx.plugin(ImageGenerationService, {
    baseUrl: BASE_URL,
    apiKeyEnv: API_KEY_ENV,
    pollIntervalMs: 1,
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
  it('omits disallowed references before opening results while retaining allowed references', async () => {
    const ctx = await mount({ allow: {
      'image2.referenceModel': ['gpt-image-2', 'nano-banana-2.1'],
      'image2.hdSize': ['4K'],
    } })
    const session = ctx.sessions.create(SessionId('e-reference-subset'))
    const result = await ctx.image2.generate({
      sessionId: session.id, prompt: '一只猫', aspectRatio: '1:1', variants: 1,
      includeReferenceModels: true,
      referenceModels: ['gpt-image-2', 'nano-banana-fast', 'nano-banana-2.1'],
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.snapshot.referenceModels?.map(item => item.model)).toEqual(['gpt-image-2'])
  })

  it('writes a failure card when this account may not run the model', async () => {
    const ctx = await mount({ allow: { 'image2.model': ['gpt-image-2.5'] } })
    const session = ctx.sessions.create(SessionId('e-model'))
    const errorLog = vi.spyOn(ctx.logger, 'error')
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1',
      variants: 1,
      model: { model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K' },
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.snapshot.failed).toBe(1)
    expect(result.value.snapshot.slots[0]?.error).toBe('生图服务出错了，请稍后重试')
    expect(JSON.stringify(result.value)).not.toContain('image2.model')
    expect(errorLog).toHaveBeenCalledWith(
      'image2: generate failed sessionId=%s category=%s',
      session.id,
      'not-permitted',
    )
  })

  it('writes a failure card when this account may not use that size', async () => {
    const ctx = await mount({ allow: { 'image2.model': ['gpt-image-2.6'], 'image2.hdSize': ['2K', '4K'] } })
    const session = ctx.sessions.create(SessionId('e-gpt-26-size'))
    const errorLog = vi.spyOn(ctx.logger, 'error')
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1',
      variants: 1,
      model: { model: 'gpt-image-2.6', quality: 'hd', size: '1K' },
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.snapshot.failed).toBe(1)
    expect(result.value.snapshot.slots[0]?.error).toBe('生图服务出错了，请稍后重试')
    expect(JSON.stringify(result.value)).not.toContain('image2.hdSize')
    expect(errorLog).toHaveBeenCalledWith(
      'image2: generate failed sessionId=%s category=%s',
      session.id,
      'not-permitted',
    )
  })

  it('admits GPT Image 2.6 when the account permits the model and 1K', async () => {
    const ctx = await mount({ allow: { 'image2.model': ['gpt-image-2.6'], 'image2.hdSize': ['1K'] } })
    const session = ctx.sessions.create(SessionId('e-gpt-26-ok'))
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

  it.each(['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst'] as const)(
    'refuses 1K for %s even when that size is entitled, and admits 2K only with the model',
    async (model) => {
      const oneK = await mount({ allow: { 'image2.model': [model], 'image2.hdSize': ['1K', '2K', '4K'] } })
      const oneKSession = oneK.sessions.create(SessionId(`e-${model}-1k`))
      await expect(oneK.image2.generate({
        sessionId: oneKSession.id,
        prompt: '一只猫',
        aspectRatio: '1:1',
        variants: 1,
        model: { model, quality: 'hd', size: '1K' },
      })).rejects.toThrow(/supported model\/quality pair/)
      const denied = await mount({ allow: { 'image2.model': [model], 'image2.hdSize': ['4K'] } })
      const deniedSession = denied.sessions.create(SessionId(`e-${model}-size`))
      const deniedResult = await denied.image2.generate({
        sessionId: deniedSession.id,
        prompt: '一只猫',
        aspectRatio: '1:1',
        variants: 1,
        model: { model, quality: 'hd', size: '2K' },
      })
      expect(deniedResult.ok).toBe(true)
      if (deniedResult.ok) {
        expect(deniedResult.value.snapshot.slots[0]?.error).toBe('生图服务出错了，请稍后重试')
        expect(JSON.stringify(deniedResult.value)).not.toContain('image2.hdSize')
      }
      const noModel = await mount({ allow: { 'image2.model': ['gpt-image-2.5'], 'image2.hdSize': ['2K'] } })
      const noModelSession = noModel.sessions.create(SessionId(`e-${model}-model`))
      const noModelResult = await noModel.image2.generate({
        sessionId: noModelSession.id,
        prompt: '一只猫',
        aspectRatio: '1:1',
        variants: 1,
        model: { model, quality: 'hd', size: '2K' },
      })
      expect(noModelResult.ok).toBe(true)
      if (noModelResult.ok) {
        expect(noModelResult.value.snapshot.slots[0]?.error).toBe('生图服务出错了，请稍后重试')
        expect(JSON.stringify(noModelResult.value)).not.toContain('image2.model')
      }
      const ctx = await mount({ allow: { 'image2.model': [model], 'image2.hdSize': ['1K', '2K'] } })
      const session = ctx.sessions.create(SessionId(`e-${model}-ok`))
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

  it.each(['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst'] as const)(
    'defaults an omitted selection to %s at 2K when that is the only runnable model',
    async (model) => {
      const ctx = await mount({ allow: { 'image2.model': [model], 'image2.hdSize': ['1K', '2K', '4K'] } })
      const session = ctx.sessions.create(SessionId(`e-${model}-default`))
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

  it('writes a failure card when this account may not run the high-definition tier', async () => {
    const ctx = await mount({ allow: { 'image2.hdSize': ['2K'] } })
    const session = ctx.sessions.create(SessionId('e-hd'))
    const errorLog = vi.spyOn(ctx.logger, 'error')
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1',
      variants: 1,
      model: { model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', effort: 'high' },
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.snapshot.failed).toBe(1)
    expect(result.value.snapshot.slots[0]?.error).toBe('生图服务出错了，请稍后重试')
    expect(JSON.stringify(result.value)).not.toContain('image2.hdSize')
    expect(errorLog).toHaveBeenCalledWith(
      'image2: generate failed sessionId=%s category=%s',
      session.id,
      'not-permitted',
    )
  })

  it('writes a failure card when this account cannot open that many slots', async () => {
    const ctx = await mount({ allow: { 'image2.variants': [1, 2] } })
    const session = ctx.sessions.create(SessionId('e-variants'))
    const errorLog = vi.spyOn(ctx.logger, 'error')
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1',
      variants: 8,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.snapshot.failed).toBe(8)
    expect(result.value.snapshot.slots[0]?.error).toBe('生图服务出错了，请稍后重试')
    expect(JSON.stringify(result.value)).not.toContain('8 images per run')
    expect(errorLog).toHaveBeenCalledWith(
      'image2: generate failed sessionId=%s category=%s',
      session.id,
      'not-permitted',
    )
  })

  it('admits a permitted selection', async () => {
    const ctx = await mount({ allow: { 'image2.model': ['gpt-image-2.5'] } })
    const session = ctx.sessions.create(SessionId('e-ok'))
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1',
      variants: 1,
      model: { model: 'gpt-image-2.5', quality: 'standard' },
    })
    expect(result.ok).toBe(true)
  })
})

describe('narrowed default', () => {
  it('resolves an omitted selection to one this account may actually run', async () => {
    // The shipped default is gpt-image-2.5/standard; forbidding it must not make
    // an omitted selection resolve to a value the very next check refuses.
    const ctx = await mount({
      allow: { 'image2.model': ['gpt-image-2.5-sunburst'], 'image2.hdSize': ['4K'] },
    })
    const session = ctx.sessions.create(SessionId('e-default'))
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
    expect(listed.value.items[0]?.model).toEqual({
      model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', effort: 'high',
    })
  })

  it('resolves an omitted selection to an HD route when the permitted model has no standard tier', async () => {
    // gpt-image-2.5-sunburst cannot run standard quality at all (supportsStandard:
    // false), so a narrowed default for it must walk the model's own hdSizes
    // rather than returning early on the supportsStandard branch.
    const ctx = await mount({
      allow: { 'image2.model': ['gpt-image-2.5-sunburst'], 'image2.hdSize': ['4K'] },
    })
    const session = ctx.sessions.create(SessionId('e-default-hd'))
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
    expect(listed.value.items[0]?.model).toEqual({ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', effort: 'high' })
  })

  it('skips a permitted HD-only model with no permitted size and keeps walking the list', async () => {
    // gpt-image-2.5-sunburst is permitted but its only routes are HD sizes this
    // composition also forbids, so resolution must continue past it instead
    // of returning early, and land on the next permitted model.
    const ctx = await mount({
      allow: { 'image2.model': ['gpt-image-2.5-sunburst', 'gpt-image-2.5'], 'image2.hdSize': [] },
    })
    const session = ctx.sessions.create(SessionId('e-default-skip'))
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
    expect(listed.value.items[0]?.model).toEqual({ model: 'gpt-image-2.5', quality: 'standard' })
  })

  it('writes a failure card when no model is permitted at all', async () => {
    const ctx = await mount({ allow: { 'image2.model': [] } })
    const session = ctx.sessions.create(SessionId('e-none'))
    const errorLog = vi.spyOn(ctx.logger, 'error')
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1',
      variants: 1,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.snapshot.slots[0]?.error).toBe('当前账号没有可用的生图模型，请联系管理员')
    expect(session.snapshotEvents().some(event => event.type === 'image2/job-end')).toBe(true)
    expect(errorLog).toHaveBeenCalledWith(
      'image2: generate failed sessionId=%s category=%s',
      session.id,
      'model-unavailable',
    )
  })
})

describe('retrySlot is not a bypass', () => {
  /** Run one job that succeeds, then widen nothing and retry its slot. */
  async function jobOn(ctx: Context, sessionName: string, model: Image2ModelSelection = {
    model: 'gpt-image-2.5', quality: 'standard',
  }) {
    const session = ctx.sessions.create(SessionId(sessionName))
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

  it('writes a failed slot when an override names a model this account may not run', async () => {
    const ctx = await mount({ allow: { 'image2.model': ['gpt-image-2.5'] } })
    const { session, jobId } = await jobOn(ctx, 'e-retry-override')
    const errorLog = vi.spyOn(ctx.logger, 'error')
    const result = await ctx.image2.retrySlot({
      sessionId: session.id,
      jobId,
      index: 0,
      model: { model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K' },
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.snapshot.slots[0]?.error).toBe('生图服务出错了，请稍后重试')
    expect(JSON.stringify(result.value)).not.toContain('image2.model')
    expect(errorLog).toHaveBeenCalledWith(
      'image2: generate failed sessionId=%s category=%s',
      session.id,
      'not-permitted',
    )
  })

  it('writes a failed slot on a plain replay of a history row this account may no longer run', async () => {
    // The row is written while the model is permitted, then the tenant is
    // downgraded. The second composition shares the first's storage root, so
    // it reopens the SAME history row — which is exactly what the gateway does
    // when a role change relaunches a tenant backend over its own DSH_HOME.
    const root = await mkdtemp(join(tmpdir(), 'dsh-image2-entitlement-'))
    roots.push(root)
    const permitted = await mount({
      allow: { 'image2.model': ['gpt-image-2.5-sunburst'], 'image2.hdSize': ['4K'] },
    }, root)
    const { jobId } = await jobOn(permitted, 'e-retry-replay', {
      model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', effort: 'high',
    })
    await permitted.fiber.dispose()
    contexts.splice(contexts.indexOf(permitted), 1)

    const downgraded = await mount({ allow: { 'image2.model': ['gpt-image-2.5'] } }, root)
    const session = downgraded.sessions.create(SessionId('e-retry-downgraded'))
    const errorLog = vi.spyOn(downgraded.logger, 'error')
    // No override: the retry inherits the row's own sunburst/4K, which
    // this composition no longer permits.
    const result = await downgraded.image2.retrySlot({ sessionId: session.id, jobId, index: 0 })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.snapshot.slots[0]?.error).toBe('生图服务出错了，请稍后重试')
    expect(JSON.stringify(result.value)).not.toContain('image2.model')
    expect(errorLog).toHaveBeenCalledWith(
      'image2: generate failed sessionId=%s category=%s',
      session.id,
      'not-permitted',
    )
  })
})

describe('reference-model entitlement and usage', () => {
  it('omits every unauthorized reference call even when a direct caller opts in', async () => {
    const ctx = await mount({ allow: { 'image2.referenceModel': [] } })
    const session = ctx.sessions.create(SessionId('e-reference-all-denied'))
    const result = await ctx.image2.generate({
      sessionId: session.id, prompt: '普通生图', aspectRatio: '1:1', variants: 1,
      model: { model: 'gpt-image-2.5', quality: 'standard' }, includeReferenceModels: true,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.snapshot.succeeded).toBe(1)
    expect(result.value.snapshot.referenceModels).toEqual([])
    const vendorRequests = vi.mocked(fetch).mock.calls
      .filter(([url]) => typeof url === 'string' && url.endsWith('/generate'))
    expect(vendorRequests).toHaveLength(1)
    expect(vendorRequests[0]?.[1]?.body).toEqual(expect.stringContaining('"model":"gpt-image-2.5"'))
  })

  it('omits unauthorized swapped references without substituting the primary model', async () => {
    const ctx = await mount({
      allow: { 'image2.referenceModel': ['gpt-image-2', 'nano-banana-fast', 'nano-banana-2-lite', 'nano-banana-2'] },
    })
    const session = ctx.sessions.create(SessionId('e-reference-swapped-denied'))
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '桌上的蓝色花瓶',
      aspectRatio: '4:3',
      variants: 1,
      model: { model: 'gpt-image-2', quality: 'standard' },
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

  it.each(['gpt-image-2', 'gpt-image-2.5'] as const)('charges the opposite GPT reference once when the primary is %s', async (primary) => {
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
        },
        'image2.hdSize': { '1K': 1, '2K': 1, '4K': 1 },
      },
    })
    const session = ctx.sessions.create(SessionId('e-reference-metered'))
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '桌上的蓝色花瓶',
      aspectRatio: '4:3',
      variants: 2,
      model: { model: primary, quality: 'standard' },
      includeReferenceModels: true,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.snapshot.succeeded).toBe(2)
    expect(result.value.snapshot.referenceModels?.map(item => item.status)).toEqual(Array(5).fill('succeeded'))
    const reference = primary === 'gpt-image-2' ? 'gpt-image-2.5' : 'gpt-image-2'
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.referenceModel', value: primary })).toBe(1)
    for (const model of [reference, 'gpt-image-2.6', 'nano-banana-fast', 'nano-banana-2-lite'] as const) {
      expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.referenceModel', value: model })).toBe(0)
    }
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.referenceModel', value: 'nano-banana-2' })).toBe(1)
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.referenceModel', value: 'nano-banana-2.1' })).toBe(0)
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.hdSize', value: '4K' })).toBe(1)
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.hdSize', value: '2K' })).toBe(0)
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.hdSize', value: '1K' })).toBe(0)
  })

  it('omits unauthorized references and fails authorized references with exhausted 2K quota', async () => {
    const ctx = await mount({
      allow: {
        'image2.referenceModel': ['gpt-image-2', 'nano-banana-2-lite', 'nano-banana-2', 'nano-banana-2.1'],
      },
      dailyLimits: { 'image2.hdSize': { '2K': 0, '4K': 0 } },
    })
    const bodies: Record<string, unknown>[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: { body?: string }) => {
      if (!String(input).endsWith('/generate')) return pngResponse()
      bodies.push(JSON.parse(init?.body ?? '{}') as Record<string, unknown>)
      return jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
    }))
    const session = ctx.sessions.create(SessionId('e-reference-narrowed'))
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '林间小屋',
      aspectRatio: '1:1',
      variants: 1,
      includeReferenceModels: true,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.snapshot.slots[0]?.status).toBe('succeeded')
    expect(result.value.snapshot.referenceModels?.map(item => [item.model, item.status])).toEqual([
      ['gpt-image-2', 'succeeded'],
      ['nano-banana-2-lite', 'succeeded'],
      ['nano-banana-2.1', 'failed'],
    ])
    expect(bodies.map(body => body.model).sort()).toEqual([
      'gpt-image-2', 'gpt-image-2.5', 'nano-banana-2-lite',
    ].sort())
    expect(result.value.snapshot.referenceModels?.[2]).toMatchObject({
      model: 'nano-banana-2.1', status: 'failed', errorSource: 'quota',
    })
    expect(result.value.snapshot.referenceModels?.[2]?.error).toBe('生成失败：服务商报错，请稍后再试')
    expect(result.value.snapshot.referenceModels?.[2]?.error).not.toMatch(/\d/)
    expect(result.value.snapshot.referenceModels?.[2]).not.toHaveProperty('limit')
    expect(result.value.snapshot.referenceModels?.[2]).not.toHaveProperty('remaining')
    const end = session.snapshotEvents().findLast(event => event.type === 'image2/job-end')
    const eventReferences = end?.type === 'image2/job-end'
      ? end.data.snapshot.referenceModelsV4
        ?? end.data.snapshot.referenceModelsV3
        ?? end.data.snapshot.referenceModelsV2
        ?? end.data.snapshot.referenceModels
      : undefined
    expect(eventReferences?.find(item => item.model === 'nano-banana-2.1')).not.toHaveProperty('errorSource')
  })

  it('charges a legacy Nano Banana 2.1 standard request as HD 2K', async () => {
    const ctx = await mount({
      dailyLimits: {
        'image2.model': { 'nano-banana-2.1': 3 },
        'image2.hdSize': { '2K': 2, '4K': 1 },
      },
    })
    const session = ctx.sessions.create(SessionId('e-nano-banana-21-charges'))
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
    const ctx = await mount({ dailyLimits: { 'image2.model': { 'gpt-image-2.5': 10 } } })
    const session = ctx.sessions.create(SessionId('e-quota-commit'))
    await ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1',
      variants: 1,
      model: { model: 'gpt-image-2.5', quality: 'standard' },
    })
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.model', value: 'gpt-image-2.5' })).toBe(9)
  })

  it('does not count an inspiration template when quota refuses the generate', async () => {
    const ctx = await mount({ dailyLimits: { 'image2.model': { 'gpt-image-2.5': 1 } } })
    const session = ctx.sessions.create(SessionId('e-quota-inspiration'))
    const request = {
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1' as const,
      variants: 1 as const,
      model: { model: 'gpt-image-2.5' as const, quality: 'standard' as const },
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
    const ctx = await mount({ dailyLimits: { 'image2.model': { 'gpt-image-2.5': 1 } } })
    const session = ctx.sessions.create(SessionId('e-quota-spent'))
    const request = {
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1' as const,
      variants: 1 as const,
      model: { model: 'gpt-image-2.5' as const, quality: 'standard' as const },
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
    const ctx = await mount({ dailyLimits: { 'image2.model': { 'gpt-image-2.5': 1 } } })
    const session = ctx.sessions.create(SessionId('e-quota-partial'))
    const result = await ctx.image2.generate({
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1',
      variants: 2,
      model: { model: 'gpt-image-2.5', quality: 'standard' },
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.snapshot.failed).toBe(2)
    expect(result.value.snapshot.slots[0]?.error).toBe('生成失败：服务商报错，请稍后再试')
    expect(result.value.snapshot.slots[0]?.error).not.toMatch(/\d/)
    expect(result.value.snapshot.slots[0]?.error).not.toContain('额度')
    expect(result.value.snapshot.slots[0]?.errorSource).toBe('quota')
    expect(result.value.snapshot.slots[1]?.errorSource).toBe('quota')
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.model', value: 'gpt-image-2.5' })).toBe(1)
  })

  it('renders a spent HD-size limit as a failed slot carrying the resolved size', async () => {
    const ctx = await mount({ dailyLimits: { 'image2.hdSize': { '4K': 1 } } })
    const session = ctx.sessions.create(SessionId('e-quota-hd'))
    const request = {
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1' as const,
      variants: 1 as const,
      model: { model: 'gpt-image-2.5-sunburst' as const, quality: 'hd' as const, size: '4K' as const, effort: 'high' as const },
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
    const ctx = await mount({ dailyLimits: { 'image2.model': { 'gpt-image-2.5': 1 } } })
    const session = ctx.sessions.create(SessionId('e-quota-retry'))
    const request = {
      sessionId: session.id,
      prompt: '一只猫',
      aspectRatio: '1:1' as const,
      variants: 1 as const,
      model: { model: 'gpt-image-2.5' as const, quality: 'standard' as const },
    }
    const generated = await ctx.image2.generate(request)
    expect(generated.ok).toBe(true)
    if (!generated.ok) return
    expect(ctx.entitlementPolicy.remainingOf({ key: 'image2.model', value: 'gpt-image-2.5' })).toBe(0)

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
