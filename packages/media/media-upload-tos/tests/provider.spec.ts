import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { MediaUploadError } from '@deepseek-ai/dsh-media-upload'
import MediaUploadRuntime from '@deepseek-ai/dsh-media-upload'
import { TosMediaUploadProvider, defaultEndpoint } from '@deepseek-ai/dsh-media-upload-tos'
import * as TosPlugin from '@deepseek-ai/dsh-media-upload-tos'

const OPTIONS = {
  bucket: 'video-plugin',
  region: 'cn-shanghai',
  endpoint: 'tos-cn-shanghai.volces.com',
  accessKeyEnv: 'TOS_TEST_AK',
  secretKeyEnv: 'TOS_TEST_SK',
  keyPrefix: 'dsh/media',
  expiresSeconds: 900,
  timeoutMs: 5_000,
}

beforeEach(() => {
  process.env.TOS_TEST_AK = 'AKLTtest'
  process.env.TOS_TEST_SK = 'secret-under-test'
})

const AT = new Date('2026-09-07T09:23:31.000Z')
const BYTES = new Uint8Array([1, 2, 3, 4])

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  delete process.env.TOS_TEST_AK
  delete process.env.TOS_TEST_SK
})

/** Record every fetch and answer with `status`. */
function stubFetch(status = 200, body = ''): ReturnType<typeof vi.fn> {
  const calls = vi.fn(async () => new Response(body, { status }))
  vi.stubGlobal('fetch', calls)
  return calls
}

describe('TosMediaUploadProvider', () => {
  it('PUTs a date-partitioned key under the prefix and answers a presigned URL', async () => {
    const calls = stubFetch()
    const provider = new TosMediaUploadProvider(OPTIONS, () => AT)

    const uploaded = await provider.upload({ data: BYTES, mediaType: 'video/mp4' })

    const [url, init] = calls.mock.calls[0] as [string, RequestInit]
    expect(url).toMatch(/^https:\/\/video-plugin\.tos-cn-shanghai\.volces\.com\/dsh\/media\/2026\/09\/07\/[0-9a-f-]{36}\.mp4$/)
    expect(init.method).toBe('PUT')
    expect((init.headers as Record<string, string>)['content-type']).toBe('video/mp4')
    expect((init.headers as Record<string, string>).authorization).toContain('TOS4-HMAC-SHA256')

    expect(uploaded.key).toMatch(/^dsh\/media\/2026\/09\/07\/[0-9a-f-]{36}\.mp4$/)
    expect(uploaded.url).toContain('X-Tos-Signature=')
    expect(uploaded.url).toContain('X-Tos-Expires=900')
    expect(uploaded.expiresAt).toBe(AT.getTime() + 900_000)
  })

  it('honors a caller lifetime over the configured default', async () => {
    stubFetch()
    const provider = new TosMediaUploadProvider(OPTIONS, () => AT)

    const uploaded = await provider.upload({ data: BYTES, mediaType: 'video/mp4', expiresSeconds: 4_000 })

    expect(uploaded.url).toContain('X-Tos-Expires=4000')
    expect(uploaded.expiresAt).toBe(AT.getTime() + 4_000_000)
  })

  it('names the object from the media type, never from the caller file name', async () => {
    stubFetch()
    const provider = new TosMediaUploadProvider(OPTIONS, () => AT)

    // A user's file name is not ours to publish into a bucket URL.
    const uploaded = await provider.upload({
      data: BYTES, mediaType: 'video/webm', fileName: '我的私密视频.webm',
    })

    expect(uploaded.key.endsWith('.webm')).toBe(true)
    expect(uploaded.key).not.toContain('私密')
  })

  it('falls back to the file name extension for an unknown media type', async () => {
    stubFetch()
    const provider = new TosMediaUploadProvider(OPTIONS, () => AT)

    const uploaded = await provider.upload({ data: BYTES, mediaType: 'application/octet-stream', fileName: 'clip.MOV' })

    expect(uploaded.key.endsWith('.mov')).toBe(true)
  })

  it('falls back to bin when neither the media type nor the name says anything', async () => {
    stubFetch()
    const provider = new TosMediaUploadProvider(OPTIONS, () => AT)

    const uploaded = await provider.upload({ data: BYTES, mediaType: 'application/octet-stream' })

    expect(uploaded.key.endsWith('.bin')).toBe(true)
  })

  it('reports a refused credential as UNAUTHORIZED', async () => {
    stubFetch(403, '{"Code":"AccessDenied"}')
    const provider = new TosMediaUploadProvider(OPTIONS, () => AT)

    await expect(provider.upload({ data: BYTES, mediaType: 'video/mp4' }))
      .rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })

  it('reports any other refusal as UPLOAD_FAILED, with the store body', async () => {
    stubFetch(500, '{"Code":"InternalError"}')
    const provider = new TosMediaUploadProvider(OPTIONS, () => AT)
    const messageMatcher: unknown = expect.stringContaining('InternalError')

    await expect(provider.upload({ data: BYTES, mediaType: 'video/mp4' }))
      .rejects.toMatchObject({ code: 'UPLOAD_FAILED', message: messageMatcher })
  })

  it('reports a transport failure as UPLOAD_FAILED', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('socket hang up') }))
    const provider = new TosMediaUploadProvider(OPTIONS, () => AT)

    await expect(provider.upload({ data: BYTES, mediaType: 'video/mp4' }))
      .rejects.toBeInstanceOf(MediaUploadError)
  })

  it('rethrows a caller abort unchanged rather than as a store failure', async () => {
    const controller = new AbortController()
    controller.abort(new Error('user cancelled'))
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('aborted') }))
    const provider = new TosMediaUploadProvider(OPTIONS, () => AT)

    await expect(provider.upload({ data: BYTES, mediaType: 'video/mp4', signal: controller.signal }))
      .rejects.not.toBeInstanceOf(MediaUploadError)
  })

  it('never collides two uploads of the same bytes', async () => {
    stubFetch()
    const provider = new TosMediaUploadProvider(OPTIONS, () => AT)

    const one = await provider.upload({ data: BYTES, mediaType: 'video/mp4' })
    const two = await provider.upload({ data: BYTES, mediaType: 'video/mp4' })

    expect(one.key).not.toBe(two.key)
  })
})

describe('defaultEndpoint', () => {
  it('derives the regional host', () => {
    expect(defaultEndpoint('cn-shanghai')).toBe('tos-cn-shanghai.volces.com')
    expect(defaultEndpoint('cn-beijing')).toBe('tos-cn-beijing.volces.com')
  })
})

describe('plugin registration', () => {
  it('registers into the seam and uploads end to end', async () => {
    const calls = stubFetch()
    const ctx = new Context()
    ctx.plugin(MediaUploadRuntime, {})
    try {
      const fiber = await ctx.plugin(TosPlugin, {
        bucket: 'video-plugin',
        accessKeyEnv: 'TOS_TEST_AK',
        secretKeyEnv: 'TOS_TEST_SK',
      })
      await ctx.mediaUpload.upload({ data: BYTES, mediaType: 'video/mp4' })
      expect(calls).toHaveBeenCalledTimes(1)

      await fiber.dispose()
      // The seam must forget a disposed provider rather than dispatch to it.
      await expect(ctx.mediaUpload.upload({ data: BYTES, mediaType: 'video/mp4' }))
        .rejects.toMatchObject({ code: 'NO_PROVIDER' })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('fails at load when the bucket is missing', async () => {
    const ctx = new Context()
    // Publish the seam first: while `mediaUpload` is still pending the TOS
    // fiber never reaches `apply`, and `ctx.plugin()` resolves instead of
    // rejecting, so the load-time failure would go unobserved.
    await ctx.plugin(MediaUploadRuntime, {})
    try {
      await expect(ctx.plugin(TosPlugin, { accessKeyEnv: 'TOS_TEST_AK', secretKeyEnv: 'TOS_TEST_SK' }))
        .rejects.toThrow('media-upload-tos: bucket is required')
      expect(ctx.mediaUpload.available).toBe(false)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('stays loadable without credentials and names the variable on first use', async () => {
    const calls = stubFetch()
    const ctx = new Context()
    ctx.plugin(MediaUploadRuntime, {})
    delete process.env.TOS_TEST_AK
    try {
      // The surrounding bundle keeps a credential-less composition loadable, so
      // the failure has to land on the call that needed the key.
      await ctx.plugin(TosPlugin, {
        bucket: 'video-plugin', accessKeyEnv: 'TOS_TEST_AK', secretKeyEnv: 'TOS_TEST_SK',
      })
      const keyMatcher: unknown = expect.stringContaining('TOS_TEST_AK')

      await expect(ctx.mediaUpload.upload({ data: BYTES, mediaType: 'video/mp4' }))
        .rejects.toMatchObject({ code: 'UNAUTHORIZED', message: keyMatcher })
      expect(calls).not.toHaveBeenCalled()
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
