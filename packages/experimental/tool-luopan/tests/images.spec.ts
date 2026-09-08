import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { AttachmentError } from '@deepseek-ai/dsh-attachment'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import {
  attachProductImages,
  imageRef,
  parseImageUrlMeta,
  routeAcceptsImages,
  selectImageCandidates,
  sniffImageMediaType,
} from '@deepseek-ai/dsh-experimental-tool-luopan/src/images.ts'
import type { ImageCandidate } from '@deepseek-ai/dsh-experimental-tool-luopan/src/images.ts'
import type { LuopanEvent } from '@deepseek-ai/dsh-experimental-tool-luopan/src/db.ts'
import { IMAGE_HUGE, IMAGE_SMALL, IMAGE_UNSIZED } from './fixture.ts'

const BUDGET = { maxImages: 2, maxImageBytes: 4_000, imageTimeoutMs: 1_000 }

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])
const GIF = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])

/** One event carrying only the fields the image path reads. */
function event(productId: string, image: string): LuopanEvent {
  return {
    scopeKey: 'video_acc_面罩',
    eventType: 'NEW_ENTRY',
    productId,
    title: '',
    shop: '',
    url: '',
    payAmount: '',
    price: '',
    leafCategory: '',
    categoryL3: '',
    category: '',
    industry: '',
    image,
  }
}

function candidate(productId: string): ImageCandidate {
  return { url: IMAGE_SMALL, productId }
}

let ctx: Context
let saveImage: ReturnType<typeof vi.fn>

beforeEach(() => {
  ctx = new Context()
  saveImage = vi.fn(async (input: { data: Uint8Array; mediaType: string; name?: string }) => ({
    attachmentId: `att-${input.name ?? 'x'}`,
    mediaType: input.mediaType,
    bytes: input.data.byteLength,
    width: 100,
    height: 100,
    name: input.name,
  }))
  ctx.provide('attachments', { saveImage } as never)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

/** Stub `fetch` with one reply reused by every call. */
function stubFetch(reply: Response | Error): void {
  vi.stubGlobal('fetch', vi.fn(() => (reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply))))
}

describe('parseImageUrlMeta', () => {
  it('reads the size and dimensions the CDN states in the URL', () => {
    expect(parseImageUrlMeta(IMAGE_SMALL)).toEqual({ bytes: 1_000, width: 100, height: 100 })
    expect(parseImageUrlMeta(IMAGE_HUGE)).toEqual({ bytes: 9_437_184, width: 4_000, height: 4_000 })
  })

  it('reports nothing for a URL without the size suffix', () => {
    expect(parseImageUrlMeta(IMAGE_UNSIZED)).toBeUndefined()
  })
})

describe('selectImageCandidates', () => {
  it('skips events with no image and URLs that state an oversized image', () => {
    const candidates = selectImageCandidates([
      event('p0', ''),
      event('p1', IMAGE_HUGE),
      event('p2', IMAGE_SMALL),
    ], BUDGET)
    expect(candidates).toEqual([{ url: IMAGE_SMALL, productId: 'p2', meta: { bytes: 1_000, width: 100, height: 100 } }])
  })

  it('admits a URL that states no size, leaving the limit to the download', () => {
    expect(selectImageCandidates([event('p1', IMAGE_UNSIZED)], BUDGET))
      .toEqual([{ url: IMAGE_UNSIZED, productId: 'p1' }])
  })

  it('stops at the image count budget', () => {
    const candidates = selectImageCandidates(
      ['p1', 'p2', 'p3'].map(productId => event(productId, IMAGE_SMALL)),
      BUDGET,
    )
    expect(candidates.map(item => item.productId)).toEqual(['p1', 'p2'])
  })
})

describe('sniffImageMediaType', () => {
  it('identifies every format the attachment store accepts', () => {
    expect(sniffImageMediaType(JPEG)).toBe('image/jpeg')
    expect(sniffImageMediaType(PNG)).toBe('image/png')
    expect(sniffImageMediaType(GIF)).toBe('image/gif')
    expect(sniffImageMediaType(WEBP)).toBe('image/webp')
  })

  it('reports nothing for bytes that are not a supported raster image', () => {
    expect(sniffImageMediaType(new Uint8Array([1, 2, 3, 4]))).toBeUndefined()
  })
})

describe('attachProductImages', () => {
  const signal = new AbortController().signal

  it('stores each downloaded image and reports its metadata', async () => {
    stubFetch(new Response(JPEG, { status: 200 }))
    const images = await attachProductImages(ctx, [candidate('p1')], BUDGET, signal)
    expect(images).toEqual([{
      attachmentId: 'att-p1.jpg',
      mediaType: 'image/jpeg',
      bytes: JPEG.byteLength,
      width: 100,
      height: 100,
      name: 'p1.jpg',
      productId: 'p1',
    }])
  })

  it('falls back to the requested display name when the store returns none', async () => {
    saveImage.mockResolvedValueOnce({ attachmentId: 'a', mediaType: 'image/png', bytes: 6, width: 1, height: 1 })
    stubFetch(new Response(PNG, { status: 200 }))
    const [image] = await attachProductImages(ctx, [candidate('p1')], BUDGET, signal)
    expect(image?.name).toBe('p1.png')
  })

  it('attaches nothing when the deployment has no attachment store', async () => {
    expect(await attachProductImages(new Context(), [candidate('p1')], BUDGET, signal)).toEqual([])
  })

  it('skips an image the CDN refuses', async () => {
    stubFetch(new Response('nope', { status: 404 }))
    expect(await attachProductImages(ctx, [candidate('p1')], BUDGET, signal)).toEqual([])
  })

  it('skips an image whose download fails while the call is still live', async () => {
    stubFetch(new Error('socket hang up'))
    expect(await attachProductImages(ctx, [candidate('p1')], BUDGET, signal)).toEqual([])
  })

  it('propagates a download failure caused by the caller cancelling', async () => {
    const controller = new AbortController()
    controller.abort()
    stubFetch(new Error('aborted'))
    await expect(attachProductImages(ctx, [candidate('p1')], BUDGET, controller.signal))
      .rejects.toThrow('aborted')
  })

  it('skips an image that turns out to exceed the byte budget', async () => {
    stubFetch(new Response(new Uint8Array(BUDGET.maxImageBytes + 1), { status: 200 }))
    expect(await attachProductImages(ctx, [candidate('p1')], BUDGET, signal)).toEqual([])
  })

  it('skips bytes that are not a supported raster image', async () => {
    stubFetch(new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 }))
    expect(await attachProductImages(ctx, [candidate('p1')], BUDGET, signal)).toEqual([])
  })

  it('skips an image the store refuses to admit', async () => {
    saveImage.mockRejectedValueOnce(new AttachmentError('too large', 'IMAGE_TOO_LARGE'))
    stubFetch(new Response(JPEG, { status: 200 }))
    expect(await attachProductImages(ctx, [candidate('p1')], BUDGET, signal)).toEqual([])
  })

  it('fails the call when the store itself faults', async () => {
    saveImage.mockRejectedValueOnce(new AttachmentError('disk full', 'ATTACHMENT_WRITE_FAILED'))
    stubFetch(new Response(JPEG, { status: 200 }))
    await expect(attachProductImages(ctx, [candidate('p1')], BUDGET, signal)).rejects.toThrow('disk full')
  })
})

describe('imageRef', () => {
  it('re-brands stored metadata into an attachment reference', () => {
    expect(imageRef({
      attachmentId: 'att-1',
      mediaType: 'image/jpeg',
      bytes: 10,
      width: 2,
      height: 3,
      name: 'p1.jpg',
      productId: 'p1',
    })).toEqual({ attachmentId: 'att-1', mediaType: 'image/jpeg', bytes: 10, width: 2, height: 3, name: 'p1.jpg' })
  })
})

describe('routeAcceptsImages', () => {
  /** A tool-execution context naming one route, or none at all. */
  function exec(provider?: string, model?: string): ToolRunContext {
    return {
      signal: new AbortController().signal,
      ...provider === undefined ? {} : {
        agent: { session: { requestHeader: () => undefined }, options: { provider, model } },
      },
    } as unknown as ToolRunContext
  }

  it('reports the route as text-only when no agent named one', async () => {
    expect(await routeAcceptsImages(ctx, exec())).toBe(false)
  })

  it('reports the route as text-only when the agent named no model', async () => {
    expect(await routeAcceptsImages(ctx, exec('deepseek'))).toBe(false)
  })

  it('reports the route as text-only when no llm service can resolve it', async () => {
    expect(await routeAcceptsImages(ctx, exec('deepseek', 'chat'))).toBe(false)
  })

  it('reports the declared image modality of the calling route', async () => {
    ctx.provide('llm', { resolveModelInfo: () => Promise.resolve({ inputModalities: ['text', 'image'] }) } as never)
    expect(await routeAcceptsImages(ctx, exec('deepseek', 'vision'))).toBe(true)
  })

  it('reports a route that declares no modalities as text-only', async () => {
    ctx.provide('llm', { resolveModelInfo: () => Promise.resolve({}) } as never)
    expect(await routeAcceptsImages(ctx, exec('deepseek', 'chat'))).toBe(false)
  })

  it('prefers the route the session request header pinned', async () => {
    ctx.provide('llm', {
      resolveModelInfo: (provider: string) => Promise.resolve({ inputModalities: provider === 'pinned' ? ['image'] : [] }),
    } as never)
    const pinned = {
      signal: new AbortController().signal,
      agent: {
        session: { requestHeader: () => ({ config: { provider: 'pinned', model: 'vision' } }) },
        options: { provider: 'deepseek', model: 'chat' },
      },
    } as unknown as ToolRunContext
    expect(await routeAcceptsImages(ctx, pinned)).toBe(true)
  })
})
