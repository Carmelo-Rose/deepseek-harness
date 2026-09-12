import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import MediaUploadRuntime, {
  MediaUploadError, type MediaUploadProvider, type UploadedMedia,
} from '@deepseek-ai/dsh-media-upload'

/** A provider that records its calls and answers a fixed URL. */
function fakeProvider(id: string): MediaUploadProvider & { calls: number } {
  const provider = {
    id,
    calls: 0,
    async upload(): Promise<UploadedMedia> {
      provider.calls += 1
      return { url: `https://store.example/${id}/object`, key: `${id}/object`, expiresAt: null }
    },
  }
  return provider
}

const REQUEST = { data: new Uint8Array([1, 2, 3]), mediaType: 'video/mp4' }

/** Boot a context with the seam mounted under `config`. */
async function seam(config: { provider?: string } = {}): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(MediaUploadRuntime, config)
  return ctx
}

describe('MediaUploadRuntime', () => {
  it('reports unavailable and refuses to dispatch with no provider', async () => {
    const ctx = await seam()
    try {
      expect(ctx.mediaUpload.available).toBe(false)
      await expect(ctx.mediaUpload.upload(REQUEST)).rejects.toMatchObject({ code: 'NO_PROVIDER' })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('auto-selects the only registered provider', async () => {
    const ctx = await seam()
    const provider = fakeProvider('tos')
    try {
      ctx.mediaUpload.registerProvider(provider)

      expect(ctx.mediaUpload.available).toBe(true)
      expect((await ctx.mediaUpload.upload(REQUEST)).url).toBe('https://store.example/tos/object')
      expect(provider.calls).toBe(1)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('refuses to guess between two providers with no pin', async () => {
    const ctx = await seam()
    try {
      ctx.mediaUpload.registerProvider(fakeProvider('tos'))
      ctx.mediaUpload.registerProvider(fakeProvider('oss'))

      // Two stores and no choice is a composition mistake, not a coin flip.
      expect(ctx.mediaUpload.available).toBe(false)
      await expect(ctx.mediaUpload.upload(REQUEST)).rejects.toBeInstanceOf(MediaUploadError)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('dispatches to the pinned provider when several are registered', async () => {
    const ctx = await seam({ provider: 'oss' })
    const tos = fakeProvider('tos')
    const oss = fakeProvider('oss')
    try {
      ctx.mediaUpload.registerProvider(tos)
      ctx.mediaUpload.registerProvider(oss)

      expect((await ctx.mediaUpload.upload(REQUEST)).url).toBe('https://store.example/oss/object')
      expect(tos.calls).toBe(0)
      expect(oss.calls).toBe(1)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('names the missing id when the pin matches nothing', async () => {
    const ctx = await seam({ provider: 'oss' })
    try {
      ctx.mediaUpload.registerProvider(fakeProvider('tos'))

      expect(ctx.mediaUpload.available).toBe(false)
      const messageMatcher: unknown = expect.stringContaining('"oss"')
      await expect(ctx.mediaUpload.upload(REQUEST))
        .rejects.toMatchObject({ code: 'NO_PROVIDER', message: messageMatcher })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('rejects a duplicate id at registration rather than at dispatch', async () => {
    const ctx = await seam()
    try {
      ctx.mediaUpload.registerProvider(fakeProvider('tos'))

      expect(() => ctx.mediaUpload.registerProvider(fakeProvider('tos'))).toThrow('duplicate provider id')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('retracts only the exact registration a disposer owns', async () => {
    const ctx = await seam()
    try {
      const first = fakeProvider('tos')
      const dispose = ctx.mediaUpload.registerProvider(first)
      dispose()
      const second = fakeProvider('tos')
      ctx.mediaUpload.registerProvider(second)

      // A stale disposer must not take down the live re-registration.
      dispose()

      expect(ctx.mediaUpload.available).toBe(true)
      expect((await ctx.mediaUpload.upload(REQUEST)).key).toBe('tos/object')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('passes the caller lifetime and signal through to the provider', async () => {
    const ctx = await seam()
    const upload = vi.fn(async () => ({ url: 'https://store.example/o', key: 'o', expiresAt: 1 }))
    try {
      ctx.mediaUpload.registerProvider({ id: 'tos', upload })
      const controller = new AbortController()

      await ctx.mediaUpload.upload({ ...REQUEST, expiresSeconds: 120, signal: controller.signal })

      expect(upload).toHaveBeenCalledWith(expect.objectContaining({
        expiresSeconds: 120,
        signal: controller.signal,
      }))
    } finally {
      await ctx.fiber.dispose()
    }
  })
})

describe('MediaUploadError', () => {
  it('carries a machine-readable code and the standard cause', () => {
    const cause = new Error('root')
    const error = new MediaUploadError('UPLOAD_FAILED', 'store refused', { cause })

    expect(error.name).toBe('MediaUploadError')
    expect(error.code).toBe('UPLOAD_FAILED')
    expect(error.cause).toBe(cause)
  })
})
