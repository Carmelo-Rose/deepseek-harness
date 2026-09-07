import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import VideoResolveRuntime, { VideoResolveError } from '@deepseek-ai/dsh-video-resolve'
import type { ResolvedVideo, VideoResolveProvider } from '@deepseek-ai/dsh-video-resolve'

const BYTES = new Uint8Array([1, 2, 3])

function provider(id: string, claims: (url: string) => boolean, over: Partial<VideoResolveProvider> = {}): VideoResolveProvider {
  return {
    id,
    canResolve: claims,
    resolve: async (): Promise<ResolvedVideo> => ({
      data: BYTES,
      mediaType: 'video/mp4',
      sourceId: id,
      title: '',
      author: '',
      sourceVideoUrl: '',
    }),
    ...over,
  }
}

let ctx: Context
let fiber: Awaited<ReturnType<Context['plugin']>>

beforeEach(async () => {
  ctx = new Context()
  fiber = await ctx.plugin(VideoResolveRuntime)
})

afterEach(async () => {
  await fiber.dispose()
})

describe('ctx.videoResolve registry', () => {
  it('dispatches to the provider that claims the URL', async () => {
    ctx.videoResolve.registerProvider(provider('other', url => url.includes('other.test')))
    ctx.videoResolve.registerProvider(provider('douyin', url => url.includes('douyin.com')))

    const result = await ctx.videoResolve.resolve({ url: 'https://v.douyin.com/abc', maxBytes: 1024 })

    expect(result.sourceId).toBe('douyin')
    expect(ctx.videoResolve.canResolve('https://v.douyin.com/abc')).toBe(true)
  })

  it('fails with NO_PROVIDER when nothing claims the URL', async () => {
    ctx.videoResolve.registerProvider(provider('douyin', url => url.includes('douyin.com')))

    expect(ctx.videoResolve.canResolve('https://example.test/clip.mp4')).toBe(false)
    await expect(ctx.videoResolve.resolve({ url: 'https://example.test/clip.mp4', maxBytes: 1024 }))
      .rejects.toMatchObject({ code: 'NO_PROVIDER' })
  })

  it('rejects a duplicate provider id instead of silently shadowing', () => {
    ctx.videoResolve.registerProvider(provider('douyin', () => true))
    expect(() => ctx.videoResolve.registerProvider(provider('douyin', () => true))).toThrow('duplicate provider id')
  })

  it('keeps the seam usable when one provider throws from canResolve', async () => {
    ctx.videoResolve.registerProvider(provider('broken', () => { throw new Error('boom') }))
    ctx.videoResolve.registerProvider(provider('douyin', url => url.includes('douyin.com')))

    const result = await ctx.videoResolve.resolve({ url: 'https://v.douyin.com/abc', maxBytes: 1024 })

    expect(result.sourceId).toBe('douyin')
  })

  it('retracts a registration when its owning fiber disposes', async () => {
    const child = await ctx.plugin({
      name: 'test-provider',
      inject: ['videoResolve'],
      apply(inner: Context) {
        inner.effect(() => inner.videoResolve.registerProvider(provider('douyin', () => true)), 'test-provider')
      },
    })
    expect(ctx.videoResolve.canResolve('https://v.douyin.com/abc')).toBe(true)

    await child.dispose()

    expect(ctx.videoResolve.canResolve('https://v.douyin.com/abc')).toBe(false)
  })

  it('is idempotent when a disposer runs after the registration is already gone', async () => {
    const disposeOne = ctx.videoResolve.registerProvider(provider('douyin', url => url.includes('douyin.com')))
    const disposeTwo = ctx.videoResolve.registerProvider(provider('other', url => url.includes('other.test')))

    // Remove the douyin entry with its own disposer.
    disposeOne()
    expect(ctx.videoResolve.canResolve('https://v.douyin.com/abc')).toBe(false)

    // A second run of the same disposer must not resurrect or throw.
    disposeOne()
    expect(ctx.videoResolve.canResolve('https://v.douyin.com/abc')).toBe(false)
    expect(ctx.videoResolve.canResolve('https://other.test/x')).toBe(true)

    disposeTwo()
  })

  it('forwards the byte cap and signal to the owning provider', async () => {
    const resolve = vi.fn(async (): Promise<ResolvedVideo> => ({
      data: BYTES, mediaType: 'video/mp4', sourceId: 'douyin', title: '', author: '', sourceVideoUrl: '',
    }))
    ctx.videoResolve.registerProvider(provider('douyin', () => true, { resolve }))
    const signal = new AbortController().signal

    await ctx.videoResolve.resolve({ url: 'https://v.douyin.com/abc', maxBytes: 4096, signal })

    expect(resolve).toHaveBeenCalledWith({ url: 'https://v.douyin.com/abc', maxBytes: 4096, signal })
  })

  it('exposes VideoResolveError with its code', () => {
    const error = new VideoResolveError('VIDEO_TOO_LARGE', 'too big')
    expect(error).toBeInstanceOf(Error)
    expect(error.name).toBe('VideoResolveError')
    expect(error.code).toBe('VIDEO_TOO_LARGE')
  })
})
