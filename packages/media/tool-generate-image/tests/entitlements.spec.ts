/**
 * Tests for `generate_image`'s entitlement enforcement: the pre-vendor refusal
 * in `execute()` for a value this account may not spend or a quota it cannot
 * cover, and the metering that bills committed images only.
 *
 * The composition without an entitlement policy is covered by the main suite
 * (tool-generate-image.spec.ts) — every test there runs unrestricted, which is
 * the proof that mounting nothing changes nothing.
 */

import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { AttachmentId, AttachmentStore } from '@deepseek-ai/dsh-attachment'
import type { ImageAttachmentRef, SaveImageAttachment, StoredImageAttachment } from '@deepseek-ai/dsh-attachment'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import EntitlementPolicyService from '@deepseek-ai/dsh-entitlement-policy'
import type { Config as EntitlementConfig } from '@deepseek-ai/dsh-entitlement-policy'
import ImageGenerationService from '@deepseek-ai/dsh-image-generation'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as ToolGenerateImage from '@deepseek-ai/dsh-tool-generate-image'

const API_KEY_ENV = 'GENERATE_IMAGE_ENTITLEMENT_TEST_KEY'
const BASE_URL = 'https://mono-image.example'
const testToolSignal = new AbortController().signal

const contexts: Context[] = []
const roots: string[] = []
let counter = 0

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
      width: 512,
      height: 512,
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
function stubVendorSuccess(): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async (input: string | URL) =>
    new URL(String(input)).pathname === '/v1/api/generate'
      ? jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
      : pngResponse())
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

/** First requested slot succeeds, every other slot fails with a vendor error. */
function stubVendorFirstSlotOnly(): ReturnType<typeof vi.fn> {
  let generateCount = 0
  const fetchMock = vi.fn(async (input: string | URL) => {
    if (new URL(String(input)).pathname === '/v1/api/generate') {
      generateCount += 1
      return generateCount === 1
        ? jsonResponse({ results: [{ url: 'https://cdn.example/out.png' }] })
        : new Response('down', { status: 503 })
    }
    return pngResponse()
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

async function mount(entitlements: Partial<EntitlementConfig>): Promise<Context> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-tool-generate-image-entitlement-'))
  roots.push(root)
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  await ctx.plugin(MemoryStore)
  await ctx.plugin(Storage)
  await ctx.plugin(StorageJson, { root: join(root, 'storage') })
  await ctx.plugin(StorageDomain, { backend: 'json' })
  process.env[API_KEY_ENV] = 'sk-test'
  await ctx.plugin(ImageGenerationService, {
    baseUrl: BASE_URL,
    apiKeyEnv: API_KEY_ENV,
    pollIntervalMs: 1,
  })
  await ctx.plugin(EntitlementPolicyService, { resetTimezone: 'Asia/Shanghai', ...entitlements })
  await ctx.plugin(ToolGenerateImage, {})
  return ctx
}

function call(ctx: Context, args: unknown): ReturnType<typeof executeToolFixture> {
  return executeToolFixture(ctx, {
    signal: testToolSignal,
    callId: ToolCallId(`call-${String(++counter)}`),
    name: 'generate_image',
    arguments: args,
  })
}

afterEach(async () => {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(process.env, API_KEY_ENV)
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

describe('generate_image entitlement admission', () => {
  it('refuses a value this account may not spend, without calling the vendor', async () => {
    const ctx = await mount({ allow: { 'generateImage.images': [] } })
    const fetchMock = stubVendorSuccess()
    const out = await call(ctx, { prompt: '一只猫' })
    expect(out.isError).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(out.content.map(b => (b.type === 'text' ? b.text : '')).join('')).toContain('is not available on this account')
  })

  it('refuses the whole call when the daily balance cannot cover every requested variant', async () => {
    const ctx = await mount({ dailyLimits: { 'generateImage.images': { default: 1 } } })
    const fetchMock = stubVendorSuccess()
    const out = await call(ctx, { prompt: '一只猫', variants: 2 })
    expect(out.isError).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
    const text = out.content.map(b => (b.type === 'text' ? b.text : '')).join('')
    expect(text).toContain('Generation failed: the provider returned an error. Please try again later.')
    expect(text).not.toMatch(/\d/)
    expect(text).not.toMatch(/daily limit|per day|left/i)
  })

  it('uses the same sentence when the balance is already zero', async () => {
    const ctx = await mount({ dailyLimits: { 'generateImage.images': { default: 1 } } })
    stubVendorSuccess()
    const first = await call(ctx, { prompt: '一只猫' })
    expect(first.isError).toBe(false)
    const fetchMock = stubVendorSuccess()
    const out = await call(ctx, { prompt: '一只猫' })
    expect(out.isError).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
    const text = out.content.map(b => (b.type === 'text' ? b.text : '')).join('')
    expect(text).toContain('Generation failed: the provider returned an error. Please try again later.')
    expect(text).not.toMatch(/\d/)
  })

  it('admits a call within the configured allowance', async () => {
    const ctx = await mount({ allow: { 'generateImage.images': ['default'] }, dailyLimits: { 'generateImage.images': { default: 5 } } })
    stubVendorSuccess()
    const out = await call(ctx, { prompt: '一只猫' })
    expect(out.isError).toBe(false)
  })
})

describe('generate_image entitlement metering', () => {
  it('bills committed images, not requested ones', async () => {
    const ctx = await mount({ dailyLimits: { 'generateImage.images': { default: 10 } } })
    stubVendorSuccess()
    await call(ctx, { prompt: '一只猫' })
    expect(ctx.entitlementPolicy.remainingOf({ key: 'generateImage.images', value: 'default' })).toBe(9)
  })

  it('meters only the slots that actually produced an image, not the ones that failed', async () => {
    const ctx = await mount({ dailyLimits: { 'generateImage.images': { default: 10 } } })
    stubVendorFirstSlotOnly()
    const out = await call(ctx, { prompt: '一只猫', variants: 2 })
    expect(out.isError).toBe(false)
    if (out.isError) return
    const value = out.value as { images: unknown[]; failedSlots: unknown[] }
    expect(value.images).toHaveLength(1)
    expect(value.failedSlots).toHaveLength(1)
    // One committed image spent, the failed slot spent nothing.
    expect(ctx.entitlementPolicy.remainingOf({ key: 'generateImage.images', value: 'default' })).toBe(9)
  })

  it('leaves the balance untouched when the call is refused before the vendor runs', async () => {
    const ctx = await mount({ dailyLimits: { 'generateImage.images': { default: 0 } } })
    stubVendorSuccess()
    const out = await call(ctx, { prompt: '一只猫' })
    expect(out.isError).toBe(true)
    expect(ctx.entitlementPolicy.remainingOf({ key: 'generateImage.images', value: 'default' })).toBe(0)
  })
})
