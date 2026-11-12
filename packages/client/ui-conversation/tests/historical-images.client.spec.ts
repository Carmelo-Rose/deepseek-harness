// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { SessionFace } from '@deepseek-ai/dsh-api-session-controller/client'
import { RemoteError, SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import { HistoricalImageCache } from '../src/client/conversation/historical-images.ts'
import type { HistoricalImageLimits } from '../src/client/conversation/historical-images.ts'

type Read = Awaited<ReturnType<SessionFace['readAttachment']>>

const LIMITS: HistoricalImageLimits = { maxConcurrentReads: 4, originalBudgetBytes: 64 * 1024 * 1024 }

function imageRef(id: string): ImageAttachmentRef {
  return {
    attachmentId: AttachmentId(id), mediaType: 'image/png', bytes: 1, width: 1, height: 1,
  }
}

function bytes(attachment: ImageAttachmentRef, length: number): Read {
  return {
    ok: true,
    value: { attachment, mediaType: 'image/png', data: new Uint8Array(length) },
  }
}

describe('HistoricalImageCache', () => {
  it('invalidates a pending image load when its Session binding is released', async () => {
    const read = Promise.withResolvers<Read>()
    const runtime = await SlotTestRuntime.create()
    const load = vi.fn(() => read.promise)
    const sessionId = await runtime.sessions.add({
      id: 's1',
      session: { readAttachment: load },
    })
    const reference = runtime.sessions.retain(sessionId)
    await reference.ready
    const cache = new HistoricalImageCache(runtime.ctx, runtime.ctx.sessions, LIMITS)
    const attachment = imageRef('image-1')

    const pending = cache.resolve(sessionId, attachment, 'display')
    expect(load).toHaveBeenCalledExactlyOnceWith(attachment, 'display')
    reference.release()
    await runtime.flush()
    read.resolve(bytes(attachment, 1))

    await expect(pending).rejects.toThrow('ui-conversation image scope was released before loading completed')
    await runtime.dispose()
  })

  it('shows a seeded URL synchronously, replaces it with canonical bytes, and revokes both', async () => {
    const revoked: string[] = []
    const created = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:canonical')
    const originalRevoke = URL.revokeObjectURL.bind(URL)
    URL.revokeObjectURL = (url: string) => { revoked.push(url) }
    try {
      const read = Promise.withResolvers<Read>()
      const runtime = await SlotTestRuntime.create()
      const sessionId = await runtime.sessions.add({ id: 's1', session: { readAttachment: () => read.promise } })
      const reference = runtime.sessions.retain(sessionId)
      await reference.ready
      const cache = new HistoricalImageCache(runtime.ctx, runtime.ctx.sessions, LIMITS)
      const attachment = imageRef('image-seeded')

      expect(cache.seed(sessionId, attachment, 'blob:seeded')).toBe(true)
      expect(cache.peek(sessionId, attachment, 'display')).toBe('blob:seeded')
      expect(cache.seed(sessionId, attachment, 'blob:duplicate')).toBe(false)
      const canonical = cache.resolve(sessionId, attachment, 'display')
      read.resolve(bytes(attachment, 1))
      await expect(canonical).resolves.toBe('blob:canonical')
      expect(cache.peek(sessionId, attachment, 'display')).toBe('blob:canonical')
      expect(revoked).toContain('blob:seeded')

      reference.release()
      await runtime.flush()
      expect(revoked).toContain('blob:canonical')
      await runtime.dispose()
    } finally {
      created.mockRestore()
      URL.revokeObjectURL = originalRevoke
    }
  })

  it('revokes a seeded preview when canonical bytes cannot be read', async () => {
    const revoked = vi.spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined)
    try {
      const runtime = await SlotTestRuntime.create()
      const sessionId = await runtime.sessions.add({
        id: 's1',
        session: {
          readAttachment: () => Promise.resolve({
            ok: false,
            error: new RemoteError('session/attachment-invalid', 'missing', { reason: 'missing' }),
          } as never),
        },
      })
      const reference = runtime.sessions.retain(sessionId)
      await reference.ready
      const cache = new HistoricalImageCache(runtime.ctx, runtime.ctx.sessions, LIMITS)
      const attachment = imageRef('image-missing')

      expect(cache.seed(sessionId, attachment, 'blob:seeded')).toBe(true)
      await expect(cache.resolve(sessionId, attachment, 'display')).rejects.toThrow('attachment-invalid: missing')
      expect(cache.peek(sessionId, attachment, 'display')).toBeUndefined()
      expect(revoked).toHaveBeenCalledWith('blob:seeded')
      reference.release()
      await runtime.dispose()
    } finally {
      revoked.mockRestore()
    }
  })

  it('refuses to seed for an unknown session', async () => {
    const runtime = await SlotTestRuntime.create()
    const cache = new HistoricalImageCache(runtime.ctx, runtime.ctx.sessions, LIMITS)
    expect(cache.seed('missing' as never, imageRef('image-unknown'), 'blob:orphan')).toBe(false)
    await runtime.dispose()
  })

  it('rejects a resolve for an unknown session and after disposal', async () => {
    const runtime = await SlotTestRuntime.create()
    // The cache is disposed with its owning fiber, as UiConversation owns it
    // in production; the runtime root outlives every cache it hosts.
    const owner = runtime.ctx.plugin(() => {})
    await owner.await()
    const cache = new HistoricalImageCache(owner.ctx, runtime.ctx.sessions, LIMITS)
    const attachment = imageRef('image-unknown')
    await expect(cache.resolve('missing' as never, attachment, 'display'))
      .rejects.toThrow('ui-conversation: unknown session "missing"')
    await owner.dispose()
    await expect(cache.resolve('missing' as never, attachment, 'display'))
      .rejects.toThrow('ui-conversation image cache is disposed')
    expect(cache.seed('missing' as never, attachment, 'blob:late')).toBe(false)
    await runtime.dispose()
  })

  it('reads each version once and keeps both URLs', async () => {
    let issued = 0
    const created = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:${String(issued += 1)}`)
    try {
      const runtime = await SlotTestRuntime.create()
      const readAttachment = vi.fn((_id: unknown, variant: unknown) =>
        Promise.resolve(bytes(imageRef('image-1'), variant === 'original' ? 4096 : 64)))
      const sessionId = await runtime.sessions.add({ id: 's1', session: { readAttachment } })
      const reference = runtime.sessions.retain(sessionId)
      await reference.ready
      const cache = new HistoricalImageCache(runtime.ctx, runtime.ctx.sessions, LIMITS)
      const attachment = imageRef('image-1')

      const display = await cache.resolve(sessionId, attachment, 'display')
      const original = await cache.resolve(sessionId, attachment, 'original')
      expect(display).not.toBe(original)
      expect(await cache.resolve(sessionId, attachment, 'display')).toBe(display)
      expect(readAttachment.mock.calls.map(call => call[1])).toEqual(['display', 'original'])
      expect(cache.peek(sessionId, attachment, 'original')).toBe(original)
      reference.release()
      await runtime.dispose()
    } finally {
      created.mockRestore()
    }
  })

  it('holds reads past the concurrency limit until a slot frees', async () => {
    const created = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:gated')
    try {
      const pending = [Promise.withResolvers<Read>(), Promise.withResolvers<Read>()]
      let started = 0
      const runtime = await SlotTestRuntime.create()
      const sessionId = await runtime.sessions.add({
        id: 's1',
        session: { readAttachment: () => pending[started++]?.promise ?? Promise.reject(new Error('unexpected read')) },
      })
      const reference = runtime.sessions.retain(sessionId)
      await reference.ready
      const cache = new HistoricalImageCache(runtime.ctx, runtime.ctx.sessions, {
        ...LIMITS,
        maxConcurrentReads: 1,
      })

      const first = cache.resolve(sessionId, imageRef('image-1'), 'display')
      const second = cache.resolve(sessionId, imageRef('image-2'), 'display')
      await Promise.resolve()
      expect(started).toBe(1)

      pending[0]?.resolve(bytes(imageRef('image-1'), 16))
      await first
      pending[1]?.resolve(bytes(imageRef('image-2'), 16))
      await second
      expect(started).toBe(2)
      reference.release()
      await runtime.dispose()
    } finally {
      created.mockRestore()
    }
  })

  it('releases least recently used full-resolution versions past the retention budget', async () => {
    let issued = 0
    const created = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:url-${String(issued += 1)}`)
    const revoked = vi.spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined)
    try {
      const sizes: Record<string, number> = { 'image-1': 100, 'image-2': 900, 'image-3': 100 }
      const runtime = await SlotTestRuntime.create()
      const sessionId = await runtime.sessions.add({
        id: 's1',
        session: {
          readAttachment: (attachment: ImageAttachmentRef) =>
            Promise.resolve(bytes(attachment, sizes[attachment.attachmentId] ?? 50)),
        },
      })
      const reference = runtime.sessions.retain(sessionId)
      await reference.ready
      const cache = new HistoricalImageCache(runtime.ctx, runtime.ctx.sessions, {
        maxConcurrentReads: 4,
        originalBudgetBytes: 1000,
      })
      const [first, second, third, tile] = ['image-1', 'image-2', 'image-3', 'image-4'].map(imageRef)

      const kept = await cache.resolve(sessionId, tile!, 'display')
      for (const attachment of [first!, second!, third!]) {
        await cache.resolve(sessionId, attachment, 'original')
      }

      // Releasing the oldest 100 bytes brings the total back to budget, so the
      // 900-byte version behind it is left alone.
      expect(cache.peek(sessionId, first!, 'original')).toBeUndefined()
      expect(cache.peek(sessionId, second!, 'original')).toBe('blob:url-3')
      expect(cache.peek(sessionId, third!, 'original')).toBe('blob:url-4')
      expect(revoked).toHaveBeenCalledWith('blob:url-2')
      // Only full-resolution versions are evicted; the tile keeps its picture.
      expect(cache.peek(sessionId, tile!, 'display')).toBe(kept)
      reference.release()
      await runtime.dispose()
    } finally {
      created.mockRestore()
      revoked.mockRestore()
    }
  })

  it('releases queued reads when the cache is disposed before their slot frees', async () => {
    const created = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:gated')
    try {
      const held = Promise.withResolvers<Read>()
      const runtime = await SlotTestRuntime.create()
      const sessionId = await runtime.sessions.add({
        id: 's1',
        session: { readAttachment: () => held.promise },
      })
      const reference = runtime.sessions.retain(sessionId)
      await reference.ready
      const owner = runtime.ctx.plugin(() => {})
      await owner.await()
      const cache = new HistoricalImageCache(owner.ctx, runtime.ctx.sessions, {
        ...LIMITS,
        maxConcurrentReads: 1,
      })

      const first = cache.resolve(sessionId, imageRef('image-1'), 'display')
      const queued = cache.resolve(sessionId, imageRef('image-2'), 'display')
      await owner.dispose()
      held.resolve(bytes(imageRef('image-1'), 16))

      await expect(first).rejects.toThrow(/disposed|released/)
      await expect(queued).rejects.toThrow(/disposed|released/)
      reference.release()
      await runtime.dispose()
    } finally {
      created.mockRestore()
    }
  })
})
