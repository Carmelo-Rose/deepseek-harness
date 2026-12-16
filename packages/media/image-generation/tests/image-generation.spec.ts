import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { Context } from '@deepseek-ai/cordis'
import { AttachmentId, AttachmentStore } from '@deepseek-ai/dsh-attachment'
import type { ImageAttachmentRef, SaveImageAttachment, StoredImageAttachment } from '@deepseek-ai/dsh-attachment'
import ImageGenerationService from '@deepseek-ai/dsh-image-generation'
import type { ImageGenerationRequest, ReplyType } from '@deepseek-ai/dsh-image-generation'
import {
  composeNanoLayerPrompt, LEGACY_NANO_LAYER_PROMPT, NANO_LAYER_OUTPUT_CONSTRAINTS,
} from '../src/nano-layer-prompt.ts'

const API_KEY_ENV = 'MONO_IMAGE_TEST_KEY'
const BASE_URL = 'https://mono-image.example'

let ctx: Context
let fiber: Awaited<ReturnType<Context['plugin']>>
let savedImages: SaveImageAttachment[]
let saveImageError: Error | undefined
let savedCount: number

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
    if (saveImageError !== undefined) throw saveImageError
    savedImages.push(input)
    const index = savedCount++
    return {
      attachmentId: AttachmentId(`sha256:${String(index).padStart(64, '0')}`),
      mediaType: input.mediaType,
      bytes: input.data.byteLength,
      width: 64,
      height: 64,
      ...(input.name === undefined ? {} : { name: input.name }),
    }
  }

  async readImage(requested: ImageAttachmentRef, _signal?: AbortSignal): Promise<StoredImageAttachment> {
    return { data: new Uint8Array([1, 2, 3]), ref: requested }
  }
}

async function mount(config: Record<string, unknown> = {}): Promise<Awaited<ReturnType<Context['plugin']>>> {
  process.env[API_KEY_ENV] = 'sk-test'
  return await ctx.plugin(ImageGenerationService, {
    baseUrl: BASE_URL,
    apiKeyEnv: API_KEY_ENV,
    pollIntervalMs: 1,
    ...config,
  })
}

const jsonResponse = (value: unknown, contentType = 'application/json'): Response =>
  new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': contentType } })

const pngResponse = (bytes: readonly number[] = [1, 2, 3]): Response =>
  new Response(new Uint8Array(bytes), { status: 200, headers: { 'content-type': 'image/png' } })

const requestBody = (fetchMock: ReturnType<typeof vi.fn>): Record<string, unknown> =>
  JSON.parse((fetchMock.mock.calls[0]?.[1] as { body?: string } | undefined)?.body as string) as Record<string, unknown>

const generateBodies = (fetchMock: ReturnType<typeof vi.fn>): Record<string, unknown>[] =>
  fetchMock.mock.calls
    .filter(call => String(call[0]).endsWith('/generate'))
    .map(call => JSON.parse((call[1] as { body: string }).body) as Record<string, unknown>)

const directResult = (url: string): Record<string, unknown> => ({ results: [{ url }] })

const REQUEST = {
  prompt: '一只坐在窗台上的橘猫',
  aspectRatio: '1:1' as const,
  variants: 1 as const,
}

beforeEach(async () => {
  ctx = new Context()
  await ctx.plugin(MemoryStore)
  savedImages = []
  savedCount = 0
  saveImageError = undefined
  fiber = await mount()
})

afterEach(async () => {
  await fiber.dispose()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(process.env, API_KEY_ENV)
  vi.useRealTimers()
})

describe('Grsai layer splitting', () => {
  const source: ImageAttachmentRef = {
    attachmentId: AttachmentId(`sha256:${'a'.repeat(64)}`),
    mediaType: 'image/png',
    bytes: 3,
    width: 2,
    height: 1,
  }
  const backgroundUrl = 'https://file4.aitohumanize.com/background.png'
  const firstUrl = 'https://file1.aitohumanize.com/first.png'
  const secondUrl = 'https://file6.aitohumanize.com/second.png'

  it('collects the complete async stack and moves only the opaque background to the bottom', async () => {
    const background = await sharp({ create: { width: 2, height: 1, channels: 3, background: '#ffffff' } }).png().toBuffer()
    const first = await sharp(new Uint8Array([255, 0, 0, 255, 0, 0, 0, 0]), {
      raw: { width: 2, height: 1, channels: 4 },
    }).png().toBuffer()
    const second = await sharp(new Uint8Array([0, 0, 0, 0, 0, 0, 255, 255]), {
      raw: { width: 2, height: 1, channels: 4 },
    }).png().toBuffer()
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ id: 'layer-task', status: 'running' }))
      .mockResolvedValueOnce(jsonResponse({ status: 'running', results: [{ url: firstUrl }] }))
      .mockResolvedValueOnce(jsonResponse({
        status: 'succeeded', results: [{ url: firstUrl }, { url: backgroundUrl }, { url: secondUrl }],
      }))
      .mockResolvedValueOnce(new Response(new Uint8Array(first)))
      .mockResolvedValueOnce(new Response(new Uint8Array(background)))
      .mockResolvedValueOnce(new Response(new Uint8Array(second)))
    vi.stubGlobal('fetch', fetchMock)

    const result = await ctx.imageGeneration.splitNanoLayers(source)

    expect(result.provider).toBe('grsai')
    expect(requestBody(fetchMock)).toMatchObject({
      model: 'nano-banana-3', imageSize: '4K', aspectRatio: 'auto', replyType: 'async',
      prompt: LEGACY_NANO_LAYER_PROMPT,
      images: ['data:image/png;base64,AQID'],
    })
    expect(fetchMock.mock.calls.map(([url]) => {
      if (typeof url === 'string') return url
      return url instanceof URL ? url.href : url.url
    })).toEqual([
      `${BASE_URL}/v1/api/generate`, `${BASE_URL}/v1/api/result?id=layer-task`, `${BASE_URL}/v1/api/result?id=layer-task`,
      firstUrl, backgroundUrl, secondUrl,
    ])
    expect(result.layers.map(layer => layer.name)).toEqual(['layer-00.png', 'layer-01.png', 'layer-02.png'])
    expect(savedImages.map(image => Buffer.from(image.data))).toEqual([background, first, second])
    expect(fetchMock.mock.calls.slice(3).map(([, options]) => options?.headers)).toEqual([undefined, undefined, undefined])
  })

  it('wraps a caller instruction with the fixed layer output rules', async () => {
    const opaque = await sharp({ create: { width: 2, height: 1, channels: 3, background: '#ffffff' } }).png().toBuffer()
    const transparent = await sharp(new Uint8Array([255, 0, 0, 255, 0, 0, 0, 0]), {
      raw: { width: 2, height: 1, channels: 4 },
    }).png().toBuffer()
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({
        status: 'succeeded', results: [{ url: backgroundUrl }, { url: firstUrl }],
      }))
      .mockResolvedValueOnce(new Response(new Uint8Array(opaque)))
      .mockResolvedValueOnce(new Response(new Uint8Array(transparent)))
    vi.stubGlobal('fetch', fetchMock)

    await ctx.imageGeneration.splitNanoLayers(source, undefined, { instruction: '只把人物拆出来' })
    expect(requestBody(fetchMock).prompt).toBe(composeNanoLayerPrompt('只把人物拆出来'))
    expect(String(requestBody(fetchMock).prompt)).toContain(NANO_LAYER_OUTPUT_CONSTRAINTS)
    expect(() => composeNanoLayerPrompt('   ')).toThrow('图层拆分说明不能为空')
  })

  it('rejects a completed stack with multiple opaque images before saving layers', async () => {
    const opaque = await sharp({ create: { width: 2, height: 1, channels: 3, background: '#ffffff' } }).png().toBuffer()
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(jsonResponse({ status: 'succeeded', results: [{ url: firstUrl }, { url: backgroundUrl }] }))
      .mockResolvedValueOnce(new Response(new Uint8Array(opaque)))
      .mockResolvedValueOnce(new Response(new Uint8Array(opaque))))

    await expect(ctx.imageGeneration.splitNanoLayers(source)).rejects.toThrow('多个不透明背景图层')
    expect(savedImages).toEqual([])
  })
})

describe('imageGeneration request validation', () => {
  it('rejects admission before any vendor request and removes the guard on unload', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const guard = ctx.plugin({ apply: (scope: Context) => {
      scope.on('image-generation/admit', async () => { throw new Error('model under maintenance') })
    } })
    await guard
    await expect(ctx.imageGeneration.generate(REQUEST).result).rejects.toThrow('model under maintenance')
    expect(fetchMock).not.toHaveBeenCalled()
    await guard.dispose()
    await expect(ctx.waterfall('image-generation/admit', 'model', BASE_URL, async () => {})).resolves.toBeUndefined()
  })
  it('rejects a blank prompt without any fetch', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(ctx.imageGeneration.generate({ ...REQUEST, prompt: '   ' }).result).rejects.toThrow('prompt')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects an over-length prompt', async () => {
    vi.stubGlobal('fetch', vi.fn())
    await expect(ctx.imageGeneration.generate({ ...REQUEST, prompt: 'a'.repeat(8001) }).result)
      .rejects.toThrow('prompt')
  })

  it('rejects an unsupported aspectRatio', async () => {
    vi.stubGlobal('fetch', vi.fn())
    await expect(ctx.imageGeneration.generate({ ...REQUEST, aspectRatio: '2:3' as never }).result)
      .rejects.toThrow('aspectRatio')
  })

  it('rejects an unsupported variants count', async () => {
    vi.stubGlobal('fetch', vi.fn())
    await expect(ctx.imageGeneration.generate({ ...REQUEST, variants: 3 }).result)
      .rejects.toThrow('variants')
  })

  it('rejects an unsupported quality tier', async () => {
    vi.stubGlobal('fetch', vi.fn())
    await expect(ctx.imageGeneration.generate({ ...REQUEST, quality: 'ultra' as never }).result)
      .rejects.toThrow('quality')
  })

  it('rejects an unsupported background value', async () => {
    vi.stubGlobal('fetch', vi.fn())
    await expect(ctx.imageGeneration.generate({ ...REQUEST, background: 'blurred' as never }).result)
      .rejects.toThrow('background')
  })

  it('rejects more than six reference images', async () => {
    vi.stubGlobal('fetch', vi.fn())
    const referenceImages = Array.from({ length: 7 }, (_, i) => `https://img.example/${String(i)}.png`)
    await expect(ctx.imageGeneration.generate({ ...REQUEST, referenceImages }).result)
      .rejects.toThrow('referenceImages')
  })

  it('rejects mixing shared and per-slot reference lists', async () => {
    vi.stubGlobal('fetch', vi.fn())
    await expect(ctx.imageGeneration.generate({
      ...REQUEST,
      referenceImages: ['https://img.example/a.png'],
      slotReferenceImages: [['https://img.example/b.png']],
    }).result).rejects.toThrow('either referenceImages or slotReferenceImages')
  })

  it('rejects slotReferenceImages that is not an array of lists', async () => {
    vi.stubGlobal('fetch', vi.fn())
    await expect(ctx.imageGeneration.generate({
      ...REQUEST,
      slotReferenceImages: 'https://img.example/a.png' as never,
    }).result).rejects.toThrow('slotReferenceImages must be an array')
    await expect(ctx.imageGeneration.generate({
      ...REQUEST,
      slotReferenceImages: ['https://img.example/a.png'] as never,
    }).result).rejects.toThrow('slotReferenceImages[0] must be an array')
  })

  it('rejects slotReferenceImages whose length is not variants', async () => {
    vi.stubGlobal('fetch', vi.fn())
    await expect(ctx.imageGeneration.generate({
      ...REQUEST,
      variants: 2,
      slotReferenceImages: [['https://img.example/a.png']],
    }).result).rejects.toThrow('slotReferenceImages length')
  })

  it('accepts an odd slot count only with one reference list per slot', async () => {
    const fetchMock = vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate') ? jsonResponse(directResult('https://cdn.example/s.png')) : pngResponse())
    vi.stubGlobal('fetch', fetchMock)
    await expect(ctx.imageGeneration.generate({ ...REQUEST, variants: 3 }).result)
      .rejects.toThrow('variants must be one of 1 / 2 / 4 / 6 / 8')
    expect(fetchMock).not.toHaveBeenCalled()
    const snapshot = await ctx.imageGeneration.generate({
      ...REQUEST,
      variants: 3,
      slotReferenceImages: [0, 1, 2].map(i => [`https://img.example/source-${String(i)}.png`]),
    }).result
    expect(snapshot.succeeded).toBe(3)
  })

  it('rejects a per-slot list longer than six', async () => {
    vi.stubGlobal('fetch', vi.fn())
    const list = Array.from({ length: 7 }, (_, i) => `https://img.example/${String(i)}.png`)
    await expect(ctx.imageGeneration.generate({
      ...REQUEST,
      slotReferenceImages: [list],
    }).result).rejects.toThrow('slotReferenceImages[0]')
  })

  it('sends a different reference list per slot', async () => {
    const fetchMock = vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate') ? jsonResponse(directResult('https://cdn.example/s.png')) : pngResponse())
    vi.stubGlobal('fetch', fetchMock)
    const snapshot = await ctx.imageGeneration.generate({
      ...REQUEST,
      variants: 2,
      slotReferenceImages: [
        ['https://img.example/master-0.png', 'https://img.example/product.png'],
        ['https://img.example/master-1.png', 'https://img.example/product.png'],
      ],
    }).result
    expect(snapshot.succeeded).toBe(2)
    expect(generateBodies(fetchMock).map(body => body.images)).toEqual([
      ['https://img.example/master-0.png', 'https://img.example/product.png'],
      ['https://img.example/master-1.png', 'https://img.example/product.png'],
    ])
  })

  it('encodes a shared attachment once across per-slot lists', async () => {
    const master0: ImageAttachmentRef = {
      attachmentId: AttachmentId(`sha256:${'a'.repeat(64)}`),
      mediaType: 'image/png', bytes: 3, width: 1, height: 1,
    }
    const master1: ImageAttachmentRef = {
      attachmentId: AttachmentId(`sha256:${'b'.repeat(64)}`),
      mediaType: 'image/png', bytes: 3, width: 1, height: 1,
    }
    const product: ImageAttachmentRef = {
      attachmentId: AttachmentId(`sha256:${'c'.repeat(64)}`),
      mediaType: 'image/png', bytes: 3, width: 1, height: 1,
    }
    const read = vi.spyOn(ctx.attachments, 'readImage')
    const fetchMock = vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate') ? jsonResponse(directResult('https://cdn.example/s.png')) : pngResponse())
    vi.stubGlobal('fetch', fetchMock)
    await ctx.imageGeneration.generate({
      ...REQUEST,
      variants: 2,
      slotReferenceImages: [[master0, product], [master1, product]],
    }).result
    expect(read).toHaveBeenCalledTimes(3)
  })

  it('rejects a reference that is not an http(s) or data URL or an absolute image path', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(ctx.imageGeneration.generate({ ...REQUEST, referenceImages: ['cat.png'] }).result)
      .rejects.toThrow('http(s) or data URL')
    await expect(ctx.imageGeneration.generate({ ...REQUEST, referenceImages: [join(tmpdir(), 'note.txt')] }).result)
      .rejects.toThrow('http(s) or data URL')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('encodes an absolute local image as a data URL and rejects unusable files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'image-ref-'))
    try {
      const file = join(dir, 'ref.png')
      await writeFile(file, Buffer.from([1, 2, 3]))
      const fetchMock = vi.fn(async (input: string | URL) =>
        String(input).endsWith('/generate') ? jsonResponse(directResult('https://cdn.example/local.png')) : pngResponse())
      vi.stubGlobal('fetch', fetchMock)
      const snapshot = await ctx.imageGeneration.generate({ ...REQUEST, referenceImages: [file] }).result
      expect(snapshot.succeeded).toBe(1)
      expect((requestBody(fetchMock) as { images: string[] }).images).toEqual(['data:image/png;base64,AQID'])

      const signaled = vi.fn(async (input: string | URL) =>
        String(input).endsWith('/generate') ? jsonResponse(directResult('https://cdn.example/local.png')) : pngResponse())
      vi.stubGlobal('fetch', signaled)
      await ctx.imageGeneration.generate({ ...REQUEST, referenceImages: [file] }, { signal: new AbortController().signal }).result
      expect((requestBody(signaled) as { images: string[] }).images).toEqual(['data:image/png;base64,AQID'])

      vi.stubGlobal('fetch', vi.fn())
      await expect(ctx.imageGeneration.generate({ ...REQUEST, referenceImages: [join(dir, 'missing.png')] }).result)
        .rejects.toThrow('missing')
      const poseDir = join(dir, 'pose.png')
      await mkdir(poseDir)
      await expect(ctx.imageGeneration.generate({ ...REQUEST, referenceImages: [poseDir] }).result)
        .rejects.toThrow('not a file')
      const empty = join(dir, 'empty.png')
      await writeFile(empty, Buffer.alloc(0))
      await expect(ctx.imageGeneration.generate({ ...REQUEST, referenceImages: [empty] }).result)
        .rejects.toThrow('empty')
      ctx.attachments.imageLimits.maxImageBytes = 2
      await expect(ctx.imageGeneration.generate({ ...REQUEST, referenceImages: [file] }).result)
        .rejects.toThrow('exceeds')
    } finally {
      ctx.attachments.imageLimits.maxImageBytes = 1024 * 1024
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('imageGeneration configuration', () => {
  it('fails loud at call time when baseUrl is unconfigured', async () => {
    await fiber.dispose()
    fiber = await mount({ baseUrl: undefined })
    vi.stubGlobal('fetch', vi.fn())
    await expect(ctx.imageGeneration.generate(REQUEST).result).rejects.toThrow('baseUrl')
  })

  it('fails loud at call time when no API key resolves', async () => {
    await fiber.dispose()
    fiber = await mount({ apiKey: '', apiKeyEnv: API_KEY_ENV })
    Reflect.deleteProperty(process.env, API_KEY_ENV)
    vi.stubGlobal('fetch', vi.fn())
    await expect(ctx.imageGeneration.generate(REQUEST).result).rejects.toThrow(API_KEY_ENV)
  })

  it('prefers a non-empty config apiKey over the environment', async () => {
    await fiber.dispose()
    fiber = await mount({ apiKey: 'sk-from-config' })
    const fetchMock = vi.fn(async (_input: string | URL, _init?: RequestInit) =>
      jsonResponse(directResult('https://cdn.example/out.png')))
    vi.stubGlobal('fetch', fetchMock)
    const run = ctx.imageGeneration.generate(REQUEST)
    await run.result
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({ authorization: 'Bearer sk-from-config' })
  })
})

describe('imageGeneration vendor flow', () => {
  it('submits the documented MONO_IMAGE body and saves the direct URL result', async () => {
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === `${BASE_URL}/v1/api/generate`) {
        expect(init?.method).toBe('POST')
        expect(init?.redirect).toBe('error')
        return jsonResponse(directResult('https://cdn.example/out.png'))
      }
      return pngResponse()
    })
    vi.stubGlobal('fetch', fetchMock)

    const run = ctx.imageGeneration.generate(REQUEST)
    const snapshot = await run.result

    const body = requestBody(fetchMock)
    expect(body).toEqual({
      model: 'gpt-image-2.5',
      prompt: '一只坐在窗台上的橘猫',
      images: [],
      aspectRatio: '1:1',
      replyType: 'json',
    })
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({
      'content-type': 'application/json',
      authorization: 'Bearer sk-test',
    })
    expect(snapshot.succeeded).toBe(1)
    expect(snapshot.failed).toBe(0)
    expect(snapshot.model).toBe('gpt-image-2.5')
    expect(snapshot.slots[0]).toMatchObject({ index: 0, status: 'succeeded', attempt: 1 })
    expect(snapshot.slots[0]?.image).toMatchObject({ mediaType: 'image/png', width: 64, height: 64 })
    expect(savedImages).toHaveLength(1)
    expect(Array.from(savedImages[0]!.data)).toEqual([1, 2, 3])
  })

  it('forwards quality, background and the configured replyType, echoing quality/background on the snapshot', async () => {
    await fiber.dispose()
    fiber = await mount({ replyType: 'async' })
    const fetchMock = vi.fn(async (input: string | URL) =>
      String(input).endsWith('/v1/api/generate')
        ? jsonResponse(directResult('https://cdn.example/out.png'))
        : pngResponse())
    vi.stubGlobal('fetch', fetchMock)

    const snapshot = await ctx.imageGeneration.generate({
      ...REQUEST, model: 'gpt-image-2.5', quality: 'high', background: 'transparent',
    }).result

    expect(requestBody(fetchMock)).toMatchObject({
      model: 'gpt-image-2.5', quality: 'high', background: 'transparent', replyType: 'async',
    })
    expect(snapshot).toMatchObject({ model: 'gpt-image-2.5', quality: 'high', background: 'transparent' })
  })

  it.each<{
    name: string
    request: Partial<ImageGenerationRequest>
    partOfBatch?: boolean
    configured?: ReplyType
    expected: ReplyType
  }>([
    { name: 'ordinary 1K', request: { model: 'nano-banana-3', imageSize: '1K' }, expected: 'json' },
    { name: 'ordinary 2K', request: { imageSize: '2K' }, expected: 'json' },
    { name: '4K', request: { model: 'nano-banana-3', imageSize: '4K' }, expected: 'async' },
    { name: '4K with pixel dimensions', request: { model: 'gpt-image-2-vip', imageSize: '4K' }, expected: 'async' },
    { name: 'multiple slots', request: { variants: 2 }, expected: 'async' },
    { name: 'one request in a batch', request: {}, partOfBatch: true, expected: 'async' },
    { name: 'deployment pins JSON', request: { imageSize: '4K' }, configured: 'json', expected: 'json' },
    { name: 'request overrides the deployment', request: { replyType: 'async' }, configured: 'json', expected: 'async' },
    { name: 'request pins JSON instead of auto', request: { variants: 2, replyType: 'json' }, expected: 'json' },
  ])('uses $expected for $name and collects each image', async ({ request, partOfBatch = false, configured, expected }) => {
    if (configured !== undefined) {
      await fiber.dispose()
      fiber = await mount({ replyType: configured })
    }
    let taskCount = 0
    const queried: string[] = []
    const direct = directResult('https://cdn.example/out.png')
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/generate')) {
        return expected === 'async' ? jsonResponse({ id: `task-${String(++taskCount)}` }) : jsonResponse(direct)
      }
      if (url.pathname.endsWith('/result')) {
        queried.push(url.searchParams.get('id') ?? '')
        return jsonResponse(direct)
      }
      return pngResponse()
    })
    vi.stubGlobal('fetch', fetchMock)
    const generation = { ...REQUEST, ...request }
    const snapshot = await ctx.imageGeneration.generate(generation, { partOfBatch }).result
    const bodies = generateBodies(fetchMock)
    expect(snapshot.succeeded).toBe(generation.variants)
    expect(bodies.map(body => body.replyType)).toEqual(Array(snapshot.succeeded).fill(expected))
    expect(queried.sort()).toEqual(expected === 'async'
      ? Array.from({ length: snapshot.succeeded }, (_, index) => `task-${String(index + 1)}`) : [])
  })

  it('omits quality and background from the body when the request carries neither', async () => {
    const fetchMock = vi.fn(async (input: string | URL) =>
      String(input).endsWith('/v1/api/generate')
        ? jsonResponse(directResult('https://cdn.example/out.png'))
        : pngResponse())
    vi.stubGlobal('fetch', fetchMock)
    const snapshot = await ctx.imageGeneration.generate(REQUEST).result

    expect(requestBody(fetchMock)).not.toHaveProperty('quality')
    expect(requestBody(fetchMock)).not.toHaveProperty('background')
    expect(snapshot).not.toHaveProperty('quality')
    expect(snapshot).not.toHaveProperty('background')
  })

  it('extracts direct URLs across the documented field spellings', async () => {
    for (const payload of [
      { results: [{ image_url: 'https://cdn.example/a.png' }] },
      { url: 'https://cdn.example/b.png' },
      { imageUrl: 'https://cdn.example/c.png' },
      { data: { url: 'https://cdn.example/d.png' } },
    ]) {
      const fetchMock = vi.fn(async (input: string | URL) =>
        String(input).endsWith('/generate') ? jsonResponse(payload) : pngResponse())
      vi.stubGlobal('fetch', fetchMock)
      const snapshot = await ctx.imageGeneration.generate(REQUEST).result
      expect(snapshot.succeeded).toBe(1)
      vi.unstubAllGlobals()
    }
  })

  it('polls the result endpoint with the task id until a URL appears', async () => {
    const polls: string[] = []
    let pollCount = 0
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input))
      if (url.pathname === '/v1/api/generate') {
        return jsonResponse({ id: 'task-42' })
      }
      if (url.pathname === '/v1/api/result') {
        polls.push(`${url.pathname}?${url.searchParams.get('id')}`)
        expect(init?.method).toBeUndefined()
        expect((init?.headers as { authorization?: string }).authorization).toBe('Bearer sk-test')
        pollCount += 1
        if (pollCount < 3) return jsonResponse({ status: 'running' })
        return jsonResponse(directResult('https://cdn.example/polled.png'))
      }
      return pngResponse()
    })
    vi.stubGlobal('fetch', fetchMock)

    const snapshot = await ctx.imageGeneration.generate(REQUEST).result

    expect(polls).toEqual(['/v1/api/result?task-42', '/v1/api/result?task-42', '/v1/api/result?task-42'])
    expect(snapshot.succeeded).toBe(1)
    expect(savedImages).toHaveLength(1)
  })

  it('allows an accepted slow task to finish within the configured budget without resubmission', async () => {
    await fiber.dispose()
    fiber = await mount({ timeoutMs: 600_000, maxAttempts: 1 })
    let clock = Date.now()
    const now = vi.spyOn(Date, 'now').mockImplementation(() => clock)
    let polls = 0
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input))
      if (url.pathname === '/v1/api/generate') return jsonResponse({ id: 'slow-task' })
      if (url.pathname === '/v1/api/result') {
        polls += 1
        if (polls === 1) {
          clock += 180_000
          return jsonResponse({ status: 'running' })
        }
        return jsonResponse(directResult('https://cdn.example/slow.png'))
      }
      return pngResponse()
    })
    vi.stubGlobal('fetch', fetchMock)
    try {
      const snapshot = await ctx.imageGeneration.generate(REQUEST).result
      expect(snapshot.succeeded).toBe(1)
      expect(generateBodies(fetchMock)).toHaveLength(1)
    } finally { now.mockRestore() }
  })

  it('reports a terminal asynchronous vendor failure instead of waiting until timeout', async () => {
    await fiber.dispose()
    fiber = await mount({ maxAttempts: 1 })
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input))
      return url.pathname === '/v1/api/generate'
        ? jsonResponse({ id: 'rejected-task' })
        : jsonResponse({ status: 'failed', error: 'reference image invalid' })
    })
    vi.stubGlobal('fetch', fetchMock)
    const snapshot = await ctx.imageGeneration.generate(REQUEST).result
    expect(snapshot.slots[0]).toMatchObject({ status: 'failed', errorSource: 'vendor', errorDetail: 'reference image invalid' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('reports the accepted task id on the slot while polling and drops it once settled', async () => {
    let pollCount = 0
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = new URL(String(input))
      if (url.pathname === '/v1/api/generate') return jsonResponse({ id: 'task-42' })
      if (url.pathname === '/v1/api/result') {
        pollCount += 1
        return jsonResponse(pollCount < 2 ? { status: 'running' } : directResult('https://cdn.example/polled.png'))
      }
      return pngResponse()
    }))
    const seen: (string | undefined)[] = []
    const snapshot = await ctx.imageGeneration.generate(REQUEST, {
      onUpdate: (update) => { seen.push(update.slots[0]?.taskId) },
    }).result
    expect(seen).toContain('task-42')
    expect(snapshot.slots[0]).not.toHaveProperty('taskId')
  })

  it('resumes a checkpointed task by polling only, never re-submitting generate', async () => {
    const paths: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = new URL(String(input))
      paths.push(`${url.pathname}${url.search}`)
      if (url.pathname === '/v1/api/result') return jsonResponse(directResult('https://cdn.example/late.png'))
      return pngResponse()
    }))
    const snapshot = await ctx.imageGeneration.resume({ taskId: 'task-7', model: 'gpt-image-2.5' }).result
    expect(snapshot).toMatchObject({ succeeded: 1, failed: 0, model: 'gpt-image-2.5' })
    expect(snapshot.slots[0]?.image).toBeDefined()
    expect(paths.filter(path => path.startsWith('/v1/api/generate'))).toEqual([])
    expect(paths).toContain('/v1/api/result?id=task-7')
    expect(savedImages).toHaveLength(1)
  })

  it('fails a resumed task whose result never appears within the budget', async () => {
    // A coarse interval keeps the fake-clock walk to a handful of polls.
    await fiber.dispose()
    fiber = await mount({ pollIntervalMs: 20_000 })
    vi.useFakeTimers()
    try {
      vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ status: 'running' })))
      const pending = ctx.imageGeneration.resume({ taskId: 'task-gone', model: 'gpt-image-2.5' }).result
      for (let elapsed = 0; elapsed < 200_000; elapsed += 20_000) {
        await vi.advanceTimersByTimeAsync(20_000)
      }
      const snapshot = await pending
      expect(snapshot.slots[0]).toMatchObject({ status: 'failed', errorCode: 'deadline-exceeded', errorSource: 'vendor', taskId: 'task-gone' })
      expect(snapshot.slots[0]?.error).toContain('接单任务仍可能执行')
      expect(savedImages).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('accepts task_id and data.id spellings for the async task id', async () => {
    for (const payload of [{ task_id: 't1' }, { data: { id: 't2' } }]) {
      const fetchMock = vi.fn(async (input: string | URL) => {
        const url = new URL(String(input))
        if (url.pathname === '/v1/api/generate') return jsonResponse(payload)
        return jsonResponse(directResult('https://cdn.example/x.png'))
      })
      vi.stubGlobal('fetch', fetchMock)
      const snapshot = await ctx.imageGeneration.generate(REQUEST).result
      expect(snapshot.succeeded).toBe(1)
      vi.unstubAllGlobals()
    }
  })

  it('keeps polling through transient poll HTTP failures', async () => {
    let pollCount = 0
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = new URL(String(input))
      if (url.pathname === '/v1/api/generate') return jsonResponse({ id: 'task-7' })
      if (url.pathname === '/v1/api/result') {
        pollCount += 1
        if (pollCount === 1) return new Response('busy', { status: 503 })
        if (pollCount === 2) return new Response('not json', { status: 200 })
        return jsonResponse(directResult('https://cdn.example/late.png'))
      }
      return pngResponse()
    }))
    const snapshot = await ctx.imageGeneration.generate(REQUEST).result
    expect(snapshot.succeeded).toBe(1)
    expect(pollCount).toBe(3)
  })

  it('encodes attachment references as data URLs in the vendor body', async () => {
    const ref: ImageAttachmentRef = {
      attachmentId: AttachmentId(`sha256:${'a'.repeat(64)}`),
      mediaType: 'image/png',
      bytes: 3,
      width: 1,
      height: 1,
    }
    const fetchMock = vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate') ? jsonResponse(directResult('https://cdn.example/r.png')) : pngResponse())
    vi.stubGlobal('fetch', fetchMock)

    const snapshot = await ctx.imageGeneration.generate({
      ...REQUEST,
      referenceImages: ['https://img.example/ref.png', ref],
    }).result

    expect(snapshot.succeeded).toBe(1)
    const body = requestBody(fetchMock) as { images: string[] }
    expect(body.images).toEqual(['https://img.example/ref.png', 'data:image/png;base64,AQID'])
  })

  it('passes the request model override instead of the config default', async () => {
    const fetchMock = vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate') ? jsonResponse(directResult('https://cdn.example/m.png')) : pngResponse())
    vi.stubGlobal('fetch', fetchMock)
    const snapshot = await ctx.imageGeneration.generate({ ...REQUEST, model: 'gpt-image-2-mini' }).result
    expect(requestBody(fetchMock).model).toBe('gpt-image-2-mini')
    expect(snapshot.model).toBe('gpt-image-2-mini')
  })

  it('surfaces a non-2xx generate response as a slot failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate')
        ? new Response('unauthorized', { status: 401 })
        : pngResponse()))
    const snapshot = await ctx.imageGeneration.generate(REQUEST).result
    expect(snapshot.succeeded).toBe(0)
    expect(snapshot.failed).toBe(1)
    expect(snapshot.slots[0]?.error).toContain('401')
    expect(snapshot.slots[0]?.errorSource).toBe('vendor')
    expect(snapshot.slots[0]?.errorDetail).toBeUndefined()
  })
})

describe('imageGeneration error classification', () => {
  it('classifies a vendor safety-rejection body as vendor, with a friendly summary and the raw text preserved', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate')
        ? new Response(
          JSON.stringify({ error: 'Your request has been blocked for safety reasons.' }),
          { status: 400, headers: { 'content-type': 'application/json' } },
        )
        : pngResponse()))
    const snapshot = await ctx.imageGeneration.generate(REQUEST).result
    expect(snapshot.failed).toBe(1)
    expect(snapshot.slots[0]?.errorSource).toBe('vendor')
    expect(snapshot.slots[0]?.error).toBe('内容被供应商安全策略拦截，请调整描述后重试')
    expect(snapshot.slots[0]?.errorDetail).toBe('Your request has been blocked for safety reasons.')
  })

  it('classifies a vendor rejection body without a safety marker as vendor, generic summary, raw text preserved', async () => {
    const fetchMock = vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate')
        ? new Response(JSON.stringify({ error: 'invalid aspect ratio' }), { status: 422 })
        : pngResponse())
    vi.stubGlobal('fetch', fetchMock)
    const snapshot = await ctx.imageGeneration.generate(REQUEST).result
    expect(snapshot.slots[0]?.errorSource).toBe('vendor')
    expect(snapshot.slots[0]?.error).toBe('图片生成请求被供应商拒绝（HTTP 422）')
    expect(snapshot.slots[0]?.errorDetail).toBe('invalid aspect ratio')
    expect(snapshot.slots[0]?.errorRaw).toBe('{"error":"invalid aspect ratio"}')
  })

  it('classifies a non-JSON HTTP failure as vendor with no detail', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate')
        ? new Response('down for maintenance', { status: 503 })
        : pngResponse()))
    const snapshot = await ctx.imageGeneration.generate(REQUEST).result
    expect(snapshot.slots[0]?.errorSource).toBe('vendor')
    expect(snapshot.slots[0]?.error).toBe('图片生成服务返回 HTTP 503')
    expect(snapshot.slots[0]?.errorDetail).toBeUndefined()
    expect(snapshot.slots[0]?.errorRaw).toBeUndefined()
  })

  it('classifies an unreachable generate endpoint as vendor', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      if (String(input).endsWith('/generate')) throw new Error('ECONNREFUSED')
      return pngResponse()
    }))
    const snapshot = await ctx.imageGeneration.generate(REQUEST).result
    expect(snapshot.slots[0]?.errorSource).toBe('vendor')
  })

  it('classifies a persistence (download/store) failure as local', async () => {
    saveImageError = new Error('disk full')
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate') ? jsonResponse(directResult('https://cdn.example/x.png')) : pngResponse()))
    const snapshot = await ctx.imageGeneration.generate(REQUEST).result
    expect(snapshot.slots[0]?.errorSource).toBe('local')
    expect(snapshot.slots[0]?.errorDetail).toBeUndefined()
  })
})

describe('imageGeneration slots', () => {
  it('runs variants in parallel and commits one attachment per slot', async () => {
    let generated = 0
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = new URL(String(input))
      if (url.pathname === '/v1/api/generate') {
        generated += 1
        return jsonResponse(directResult(`https://cdn.example/v${String(generated)}.png`))
      }
      return pngResponse([generated])
    }))
    const snapshot = await ctx.imageGeneration.generate({ ...REQUEST, variants: 4 }).result
    expect(snapshot.succeeded).toBe(4)
    expect(savedImages).toHaveLength(4)
    expect(snapshot.slots.map(slot => slot.status)).toEqual(['succeeded', 'succeeded', 'succeeded', 'succeeded'])
  })

  it('retries a failed attempt within one slot and reports the attempt count', async () => {
    let generateCount = 0
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = new URL(String(input))
      if (url.pathname === '/v1/api/generate') {
        generateCount += 1
        if (generateCount === 1) return new Response('boom', { status: 500 })
        return jsonResponse(directResult('https://cdn.example/second.png'))
      }
      return pngResponse()
    }))
    const snapshots: number[] = []
    const snapshot = await ctx.imageGeneration.generate(REQUEST, {
      onUpdate: update => snapshots.push(update.slots[0]!.attempt),
    }).result
    expect(generateCount).toBe(2)
    expect(snapshot.succeeded).toBe(1)
    expect(snapshot.slots[0]?.attempt).toBe(2)
    expect(snapshots[0]).toBe(0)
    expect(snapshots).toContain(2)
  })

  it('fails the slot after exhausting maxAttempts and still resolves the run', async () => {
    await fiber.dispose()
    fiber = await mount({ maxAttempts: 2 })
    let generateCount = 0
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = new URL(String(input))
      if (url.pathname === '/v1/api/generate') {
        generateCount += 1
        return new Response('down', { status: 503 })
      }
      return pngResponse()
    }))
    const snapshot = await ctx.imageGeneration.generate(REQUEST).result
    expect(generateCount).toBe(2)
    expect(snapshot.succeeded).toBe(0)
    expect(snapshot.failed).toBe(1)
    expect(snapshot.slots[0]?.error).toContain('503')
  })

  it('reports a saveImage rejection as a persistence failure without another vendor call', async () => {
    saveImageError = new Error('image exceeds the 2000px admission limit; shrink the image')
    let generateCount = 0
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = new URL(String(input))
      if (url.pathname === '/v1/api/generate') {
        generateCount += 1
        return jsonResponse(directResult('https://cdn.example/big.png'))
      }
      return pngResponse()
    }))
    const snapshot = await ctx.imageGeneration.generate(REQUEST).result
    expect(generateCount).toBe(1)
    expect(snapshot.succeeded).toBe(0)
    expect(snapshot.failed).toBe(1)
    expect(snapshot.slots[0]?.error).toContain('保存失败')
    expect(snapshot.slots[0]?.error).toContain('2000px')
  })

  it('retries persistence after a transient download failure', async () => {
    let downloadCount = 0
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = new URL(String(input))
      if (url.pathname === '/v1/api/generate') return jsonResponse(directResult('https://cdn.example/flicker.png'))
      downloadCount += 1
      if (downloadCount === 1) return new Response('gone', { status: 502 })
      return pngResponse()
    }))
    const snapshot = await ctx.imageGeneration.generate(REQUEST).result
    expect(downloadCount).toBe(2)
    expect(snapshot.succeeded).toBe(1)
  })

  it('normalizes an image/jpg content type to image/jpeg and defaults unknown types to png', async () => {
    let call = 0
    vi.stubGlobal('fetch', vi.fn(async () => {
      call += 1
      if (call === 1) return jsonResponse(directResult('https://cdn.example/a.jpg'))
      if (call === 2) return new Response(new Uint8Array([9]), { status: 200, headers: { 'content-type': 'image/jpg' } })
      if (call === 3) return jsonResponse(directResult('https://cdn.example/b.bin'))
      return new Response(new Uint8Array([8]), { status: 200, headers: { 'content-type': 'application/octet-stream' } })
    }))
    await ctx.imageGeneration.generate(REQUEST).result
    expect(savedImages[0]?.mediaType).toBe('image/jpeg')
    await ctx.imageGeneration.generate(REQUEST).result
    expect(savedImages[1]?.mediaType).toBe('image/png')
  })
})

describe('imageGeneration cancellation', () => {
  it('soft cancel lets an in-flight vendor request finish and commit', async () => {
    const run = ctx.imageGeneration.generate(REQUEST)
    let releaseGenerate: ((value: Response) => void) | undefined
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = new URL(String(input))
      if (url.pathname === '/v1/api/generate') {
        run.cancel()
        return await new Promise<Response>((resolve) => {
          releaseGenerate = resolve
        })
      }
      return pngResponse()
    }))
    await vi.waitFor(() => { expect(releaseGenerate).toBeDefined() })
    releaseGenerate?.(jsonResponse(directResult('https://cdn.example/slow.png')))

    const snapshot = await run.result
    expect(snapshot.stopped).toBe(true)
    expect(snapshot.succeeded).toBe(1)
    expect(snapshot.slots[0]?.image).toBeDefined()
  })

  it('soft cancel before any slot starts blocks every slot without a fetch', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const run = ctx.imageGeneration.generate({ ...REQUEST, variants: 4 })
    run.cancel()
    const snapshot = await run.result
    expect(fetchMock).not.toHaveBeenCalled()
    expect(snapshot.stopped).toBe(true)
    expect(snapshot.succeeded).toBe(0)
    expect(snapshot.failed).toBe(4)
    expect(snapshot.slots.every(slot => slot.error === '已停止，未再重试')).toBe(true)
  })

  it('soft cancel stops retries of a failing slot', async () => {
    let generateCount = 0
    const run = ctx.imageGeneration.generate(REQUEST)
    vi.stubGlobal('fetch', vi.fn(async () => {
      generateCount += 1
      run.cancel()
      return new Response('down', { status: 503 })
    }))
    const snapshot = await run.result
    expect(generateCount).toBe(1)
    expect(snapshot.slots[0]?.error).toBe('已停止，未再重试')
  })

  it('rejects the run when the caller signal is already aborted', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const controller = new AbortController()
    controller.abort(new Error('caller cancelled'))
    await expect(ctx.imageGeneration.generate(REQUEST, { signal: controller.signal }).result)
      .rejects.toThrow('caller cancelled')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects the run with the fetch abort when the caller aborts mid-request', async () => {
    const controller = new AbortController()
    const run = ctx.imageGeneration.generate(REQUEST, { signal: controller.signal })
    vi.stubGlobal('fetch', vi.fn(async () => {
      controller.abort(new DOMException('The operation was aborted.', 'AbortError'))
      throw new DOMException('The operation was aborted.', 'AbortError')
    }))
    await expect(run.result).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('durable asynchronous collection', () => {
  it('awaits the acceptance checkpoint before polling and forwards per-request reply mode', async () => {
    let release: (() => void) | undefined
    let accepted: (() => void) | undefined
    const checkpointEntered = new Promise<void>((resolve) => { accepted = resolve })
    const checkpointWrite = new Promise<void>((resolve) => { release = resolve })
    const fetchMock = vi.fn(async (input: string | URL) => {
      const path = new URL(String(input)).pathname
      if (path.endsWith('/generate')) return jsonResponse({ id: 'durable-task' })
      if (path.endsWith('/result')) return jsonResponse(directResult('https://cdn.example/durable.png'))
      return pngResponse()
    })
    vi.stubGlobal('fetch', fetchMock)
    const deadline = Date.now() + 60_000
    const result = ctx.imageGeneration.generate({ ...REQUEST, replyType: 'async', maxAttempts: 1 }, {
      deadline,
      onTaskAccepted: async (checkpoint) => {
        expect(checkpoint).toEqual({ slotIndex: 0, taskId: 'durable-task', model: 'gpt-image-2.5', deadline })
        accepted?.()
        await checkpointWrite
      },
    }).result
    await checkpointEntered
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(requestBody(fetchMock).replyType).toBe('async')
    release?.()
    expect((await result).succeeded).toBe(1)
    expect(generateBodies(fetchMock)).toHaveLength(1)
  })

  it('retains an accepted id after a checkpoint failure without polling or another submission', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ id: 'saved-by-vendor' }))
    vi.stubGlobal('fetch', fetchMock)
    const snapshot = await ctx.imageGeneration.generate({ ...REQUEST, replyType: 'async' }, {
      onTaskAccepted: async () => { throw new Error('disk full') },
    }).result
    expect(snapshot.slots[0]).toMatchObject({ status: 'failed', taskId: 'saved-by-vendor', errorCode: 'task-checkpoint-failed' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each([
    { phase: 'poll', httpStatus: 200, status: 'failed', code: 'vendor-task-failed', taskId: 'failed-task' },
    { phase: 'poll', httpStatus: 400, status: 'failed', code: 'vendor-task-failed', taskId: 'failed-task' },
    { phase: 'poll', httpStatus: 200, status: 'violation', code: 'vendor-task-violation', taskId: 'failed-task' },
    { phase: 'poll', httpStatus: 400, status: 'violation', code: 'vendor-task-violation', taskId: 'failed-task' },
    { phase: 'submit', httpStatus: 400, status: 'violation', code: 'vendor-task-violation', taskId: 'failed-task' },
    { phase: 'submit', httpStatus: 200, status: 'violation', code: 'vendor-task-violation', taskId: undefined },
  ])('ends at $phase and never re-submits after HTTP $httpStatus reports $status', async ({ phase, httpStatus, status, code, taskId }) => {
    const responseBody = JSON.stringify({ id: taskId, status, error: 'invalid reference' })
    const fetchMock = vi.fn(async (input: string | URL) => phase === 'poll' && String(input).endsWith('/generate')
      ? jsonResponse({ id: taskId }) : new Response(responseBody, { status: httpStatus }))
    vi.stubGlobal('fetch', fetchMock)
    const snapshot = await ctx.imageGeneration.generate({ ...REQUEST, replyType: 'async' }).result
    expect(snapshot.slots[0]).toMatchObject({ status: 'failed', errorCode: code, attempt: 1, errorRaw: responseBody })
    expect(snapshot.slots[0]?.taskId).toBe(taskId)
    expect(generateBodies(fetchMock)).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(phase === 'poll' ? 2 : 1)
  })

  it.each([401, 403])('collects the same accepted task after HTTP %i query authentication is repaired', async (status) => {
    const requestedIds: (string | null)[] = []
    const authorization: (string | undefined)[] = []
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/generate')) return jsonResponse({ id: 'auth-task' })
      if (url.pathname.endsWith('/result')) {
        requestedIds.push(url.searchParams.get('id'))
        authorization.push(new Headers(init?.headers).get('authorization') ?? undefined)
        if (requestedIds.length === 1) {
          process.env[API_KEY_ENV] = 'sk-repaired-test'
          return new Response(JSON.stringify({ status: 'failed', error: 'query authorization denied' }), { status })
        }
        return jsonResponse(directResult('https://cdn.example/auth-recovered.png'))
      }
      return pngResponse()
    })
    vi.stubGlobal('fetch', fetchMock)
    const snapshot = await ctx.imageGeneration.generate({ ...REQUEST, replyType: 'async' }, {
      deadline: Date.now() + 60_000,
    }).result
    expect(snapshot.succeeded).toBe(1)
    expect(requestedIds).toEqual(['auth-task', 'auth-task'])
    expect(authorization).toEqual(['Bearer sk-test', 'Bearer sk-repaired-test'])
    expect(generateBodies(fetchMock)).toHaveLength(1)
  })

  it('retains an uncollected task when query authentication never recovers before its original deadline', async () => {
    await fiber.dispose()
    fiber = await mount({ pollIntervalMs: 10, pollBackoffMaxMs: 20 })
    vi.useFakeTimers()
    const requestedIds: (string | null)[] = []
    const fetchMock = vi.fn(async (input: string | URL) => {
      requestedIds.push(new URL(String(input)).searchParams.get('id'))
      return new Response(JSON.stringify({ status: 'failed', error: 'query authorization denied' }), { status: 403 })
    })
    vi.stubGlobal('fetch', fetchMock)
    const deadline = Date.now() + 35
    const result = ctx.imageGeneration.resume({ taskId: 'auth-pending', model: 'gpt-image-2.5' }, { deadline }).result
    await vi.advanceTimersByTimeAsync(34)
    expect(requestedIds).toEqual(['auth-pending', 'auth-pending'])
    await vi.advanceTimersByTimeAsync(1)
    const snapshot = await result
    expect(snapshot.slots[0]).toMatchObject({ status: 'failed', taskId: 'auth-pending', errorCode: 'query-auth-failed' })
    expect(snapshot.slots[0]?.error).toContain('勿重复提交')
    expect(generateBodies(fetchMock)).toHaveLength(0)
  })

  it('marks a lost async submission response unknown and never blindly re-submits', async () => {
    const fetchMock = vi.fn(async () => { throw new Error('connection reset after acceptance') })
    vi.stubGlobal('fetch', fetchMock)
    const snapshot = await ctx.imageGeneration.generate({ ...REQUEST, replyType: 'async' }).result
    expect(snapshot.slots[0]).toMatchObject({ status: 'failed', errorCode: 'submission-outcome-unknown', attempt: 1 })
    expect(snapshot.slots[0]).not.toHaveProperty('taskId')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('marks unusable successful async replies unknown without retrying', async () => {
    for (const response of [new Response('truncated json'), jsonResponse({ status: 'accepted' }), jsonResponse({ id: '' }), jsonResponse(null), new Response('gateway timeout', { status: 504 })]) {
      const fetchMock = vi.fn(async () => response)
      vi.stubGlobal('fetch', fetchMock)
      const snapshot = await ctx.imageGeneration.generate({ ...REQUEST, replyType: 'async' }).result
      expect(snapshot.slots[0]?.errorCode).toBe('submission-outcome-unknown')
      expect(fetchMock).toHaveBeenCalledTimes(1)
    }
  })

  it('collects the same task through a transport outage and a transient HTTP failure', async () => {
    const requestedIds: (string | null)[] = []
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/result')) {
        requestedIds.push(url.searchParams.get('id'))
        if (requestedIds.length === 1) throw new Error('network disconnected')
        if (requestedIds.length === 2) return new Response('temporarily unavailable', { status: 503 })
        return jsonResponse(directResult('https://cdn.example/restored.png'))
      }
      return pngResponse()
    })
    vi.stubGlobal('fetch', fetchMock)
    const snapshot = await ctx.imageGeneration.resume({ taskId: 'original-task', model: 'gpt-image-2.5' }, {
      deadline: Date.now() + 60_000,
    }).result
    expect(snapshot.succeeded).toBe(1)
    expect(requestedIds).toEqual(['original-task', 'original-task', 'original-task'])
    expect(generateBodies(fetchMock)).toHaveLength(0)
  })

  it('collects a completed accepted task with one final query after the original deadline', async () => {
    const requestedIds: (string | null)[] = []
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/result')) {
        requestedIds.push(url.searchParams.get('id'))
        return jsonResponse(directResult('https://cdn.example/late-completed.png'))
      }
      return pngResponse()
    })
    vi.stubGlobal('fetch', fetchMock)
    const snapshot = await ctx.imageGeneration.resume({ taskId: 'expired-task', model: 'gpt-image-2.5' }, {
      deadline: Date.now() - 1,
    }).result
    expect(snapshot.slots[0]?.status).toBe('succeeded')
    expect(snapshot.slots[0]?.image).toBeDefined()
    expect(requestedIds).toEqual(['expired-task'])
    expect(generateBodies(fetchMock)).toHaveLength(0)
  })

  it.each([
    { outcome: 'pending', errorCode: 'deadline-exceeded', response: () => jsonResponse({ status: 'processing' }) },
    { outcome: 'non-JSON', errorCode: 'deadline-exceeded', response: () => new Response('not json') },
    { outcome: 'HTTP failure', errorCode: 'deadline-exceeded', response: () => new Response('temporarily unavailable', { status: 503 }) },
    { outcome: 'HTTP 401', errorCode: 'query-auth-failed', response: () => new Response('unauthorized', { status: 401 }) },
    { outcome: 'HTTP 403', errorCode: 'query-auth-failed', response: () => new Response('forbidden', { status: 403 }) },
    { outcome: 'network failure', errorCode: 'deadline-exceeded', response: () => Promise.reject(new Error('network disconnected')) },
  ])('fails an expired accepted task after one $outcome result query and retains its id', async ({ outcome, errorCode, response }) => {
    const requestedIds: (string | null)[] = []
    const fetchMock = vi.fn(async (input: string | URL) => {
      requestedIds.push(new URL(String(input)).searchParams.get('id'))
      return await response()
    })
    vi.stubGlobal('fetch', fetchMock)
    const snapshot = await ctx.imageGeneration.resume({ taskId: `expired-${outcome}`, model: 'gpt-image-2.5' }, {
      deadline: Date.now() - 1,
    }).result
    expect(snapshot.slots[0]).toMatchObject({ status: 'failed', taskId: `expired-${outcome}`, errorCode })
    expect(snapshot.slots[0]?.error).toContain('原收取时限')
    expect(requestedIds).toEqual([`expired-${outcome}`])
    expect(generateBodies(fetchMock)).toHaveLength(0)
  })

  it('rejects an expired resume when hard cancellation aborts its final query', async () => {
    const controller = new AbortController()
    const requestedIds: (string | null)[] = []
    let markQueryStarted!: () => void
    const queryStarted = new Promise<void>((resolve) => { markQueryStarted = resolve })
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      requestedIds.push(new URL(String(input)).searchParams.get('id'))
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'))
        }, { once: true })
        markQueryStarted()
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    const result = ctx.imageGeneration.resume({ taskId: 'expired-cancelled', model: 'gpt-image-2.5' }, {
      deadline: Date.now() - 1,
      signal: controller.signal,
    }).result
    await queryStarted
    controller.abort(new Error('caller cancelled'))
    await expect(result).rejects.toThrow('caller cancelled')
    expect(requestedIds).toEqual(['expired-cancelled'])
    expect(generateBodies(fetchMock)).toHaveLength(0)
  })

  it('bounds a hanging result download by the original deadline and retains its task id', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const path = new URL(String(input)).pathname
      if (path.endsWith('/generate')) return jsonResponse({ id: 'download-task', url: 'https://cdn.example/hanging.png' })
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const reason: unknown = init.signal?.reason
          reject(reason instanceof Error ? reason : new Error('download aborted'))
        }, { once: true })
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    const result = ctx.imageGeneration.generate({ ...REQUEST, replyType: 'async' }, { deadline: Date.now() + 100 }).result
    await vi.advanceTimersByTimeAsync(100)
    const snapshot = await result
    expect(snapshot.slots[0]).toMatchObject({ status: 'failed', taskId: 'download-task', errorCode: 'deadline-exceeded' })
    expect(generateBodies(fetchMock)).toHaveLength(1)
  })
})

describe('imageGeneration timeout budget', () => {
  it('waits for the durable submission checkpoint before sending a vendor request', async () => {
    const entered = Promise.withResolvers<undefined>()
    const checkpoint = Promise.withResolvers<undefined>()
    const fetchMock = vi.fn(async (input: string | URL) => String(input).endsWith('/generate')
      ? jsonResponse(directResult('https://cdn.example/image.png')) : pngResponse())
    vi.stubGlobal('fetch', fetchMock)
    const pending = ctx.imageGeneration.generate({ ...REQUEST, replyType: 'async' }, {
      onBeforeSubmit: async () => { entered.resolve(undefined); await checkpoint.promise },
    }).result
    await entered.promise
    expect(fetchMock).not.toHaveBeenCalled()
    checkpoint.resolve(undefined)
    expect((await pending).succeeded).toBe(1)
    expect(generateBodies(fetchMock)).toHaveLength(1)
  })

  it('does not submit when the in-flight checkpoint cannot be stored', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const result = await ctx.imageGeneration.generate({ ...REQUEST, replyType: 'async' }, {
      onBeforeSubmit: async () => { throw new Error('disk unavailable') },
    }).result
    expect(result.slots[0]).toMatchObject({ status: 'failed', errorSource: 'local' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('keeps collecting the accepted task after the first deadline without submitting it again', async () => {
    await fiber.dispose()
    fiber = await mount({ timeoutMs: 20, pollIntervalMs: 1, pollBackoffMaxMs: 2 })
    vi.useFakeTimers()
    const start = Date.now()
    const ids: (string | null)[] = []
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/generate')) return jsonResponse({ id: 'late-task' })
      if (url.pathname.endsWith('/result')) {
        ids.push(url.searchParams.get('id'))
        return jsonResponse(Date.now() - start < 35 ? { status: 'running' } : directResult('https://cdn.example/late.png'))
      }
      return pngResponse()
    })
    vi.stubGlobal('fetch', fetchMock)
    const result = ctx.imageGeneration.generate({ ...REQUEST, replyType: 'async' }, { keepCollectingAccepted: true }).result
    await vi.advanceTimersByTimeAsync(100)
    const settled = (await result).slots[0]
    expect(settled?.status).toBe('succeeded')
    expect(settled?.image).toBeDefined()
    expect(generateBodies(fetchMock)).toHaveLength(1)
    expect(ids.length).toBeGreaterThan(1)
    expect(ids.every(id => id === 'late-task')).toBe(true)
  })

  it('ends continuous collection when the vendor explicitly fails the accepted task', async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/generate')) return jsonResponse({ id: 'failed-task' })
      return jsonResponse({ status: 'failed', error: 'quota exhausted' })
    })
    vi.stubGlobal('fetch', fetchMock)
    const result = await ctx.imageGeneration.generate({ ...REQUEST, replyType: 'async' }, { keepCollectingAccepted: true }).result
    expect(result.slots[0]).toMatchObject({ status: 'failed', errorCode: 'vendor-task-failed', taskId: 'failed-task' })
    expect(generateBodies(fetchMock)).toHaveLength(1)
  })

  it('fails slots with the timeout message once the whole-run budget ends', async () => {
    await fiber.dispose()
    fiber = await mount({ timeoutMs: 20 })
    let generateCount = 0
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = new URL(String(input))
      if (url.pathname === '/v1/api/generate') {
        generateCount += 1
        return jsonResponse({ id: 'task-slow' })
      }
      return jsonResponse({ status: 'running' })
    }))
    const snapshot = await ctx.imageGeneration.generate(REQUEST).result
    expect(generateCount).toBe(1)
    expect(snapshot.failed).toBe(1)
    expect(snapshot.slots[0]?.errorCode).toBe('deadline-exceeded')
    expect(snapshot.slots[0]?.error).toContain('勿重复提交')
  })
})

describe('imageGeneration progress', () => {
  it('emits an initial all-generating snapshot and updates on every change', async () => {
    const statuses: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate') ? jsonResponse(directResult('https://cdn.example/p.png')) : pngResponse()))
    const snapshot = await ctx.imageGeneration.generate(REQUEST, {
      onUpdate: update => statuses.push(update.slots[0]!.status),
    }).result
    expect(statuses[0]).toBe('generating')
    expect(statuses.at(-1)).toBe('succeeded')
    expect(snapshot.slots).toHaveLength(1)
  })
})

describe('imageGeneration high-definition sizing', () => {
  it('defaults Nano Banana 2.1 to 2K even when it is the configured model', async () => {
    await fiber.dispose()
    fiber = await mount({ model: 'nano-banana-2.1' })
    const fetchMock = vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate') ? jsonResponse(directResult('https://cdn.example/p.png')) : pngResponse())
    vi.stubGlobal('fetch', fetchMock)
    const snapshot = await ctx.imageGeneration.generate(REQUEST).result
    expect(requestBody(fetchMock)).toMatchObject({ model: 'nano-banana-2.1', imageSize: '2K' })
    expect(snapshot.imageSize).toBe('2K')
  })

  it('writes imageSize into the vendor body and records it on the snapshot', async () => {
    const fetchMock = vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate') ? jsonResponse(directResult('https://cdn.example/p.png')) : pngResponse())
    vi.stubGlobal('fetch', fetchMock)
    const snapshot = await ctx.imageGeneration.generate({
      ...REQUEST,
      model: 'nano-banana-2',
      imageSize: '4K',
    }).result
    expect(requestBody(fetchMock)).toMatchObject({ model: 'nano-banana-2', aspectRatio: '1:1', imageSize: '4K' })
    expect(snapshot.model).toBe('nano-banana-2')
    expect(snapshot.imageSize).toBe('4K')
  })

  it('encodes gpt-image-2-vip size as pixel dimensions in aspectRatio with no imageSize field', async () => {
    const fetchMock = vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate') ? jsonResponse(directResult('https://cdn.example/p.png')) : pngResponse())
    vi.stubGlobal('fetch', fetchMock)
    const snapshot = await ctx.imageGeneration.generate({
      ...REQUEST,
      aspectRatio: '9:16',
      model: 'gpt-image-2-vip',
      imageSize: '4K',
    }).result
    const body = requestBody(fetchMock)
    expect(body).toMatchObject({ model: 'gpt-image-2-vip', aspectRatio: '2160x3840' })
    expect(body).not.toHaveProperty('imageSize')
    expect(snapshot.model).toBe('gpt-image-2-vip')
    expect(snapshot.imageSize).toBe('4K')
  })

  it('encodes gpt-image-2.5-flare size as pixel dimensions in aspectRatio with no imageSize field', async () => {
    const fetchMock = vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate') ? jsonResponse(directResult('https://cdn.example/p.png')) : pngResponse())
    vi.stubGlobal('fetch', fetchMock)
    const snapshot = await ctx.imageGeneration.generate({
      ...REQUEST,
      aspectRatio: '3:4',
      model: 'gpt-image-2.5-flare',
      imageSize: '2K',
    }).result
    const body = requestBody(fetchMock)
    expect(body).toMatchObject({ model: 'gpt-image-2.5-flare', aspectRatio: '1728x2304' })
    expect(body).not.toHaveProperty('imageSize')
    expect(snapshot.model).toBe('gpt-image-2.5-flare')
    expect(snapshot.imageSize).toBe('2K')
  })

  it('encodes gpt-image-2.5-sunburst 4K as pixel dimensions in aspectRatio', async () => {
    const fetchMock = vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate') ? jsonResponse(directResult('https://cdn.example/p.png')) : pngResponse())
    vi.stubGlobal('fetch', fetchMock)
    const snapshot = await ctx.imageGeneration.generate({
      ...REQUEST,
      aspectRatio: '3:4',
      model: 'gpt-image-2.5-sunburst',
      imageSize: '4K',
    }).result
    const body = requestBody(fetchMock)
    expect(body).toMatchObject({ model: 'gpt-image-2.5-sunburst', aspectRatio: '2448x3264' })
    expect(body).not.toHaveProperty('imageSize')
    expect(snapshot.model).toBe('gpt-image-2.5-sunburst')
    expect(snapshot.imageSize).toBe('4K')
  })

  it.each([
    ['gpt-image-2.6-flare', '1K', '864x1152'],
    ['gpt-image-2.6-flare', '2K', '1728x2304'],
    ['gpt-image-2.6-sunburst', '1K', '864x1152'],
    ['gpt-image-2.6-sunburst', '4K', '2448x3264'],
  ] as const)('encodes %s at %s as pixel dimensions in aspectRatio with no imageSize field', async (model, imageSize, pixels) => {
    const fetchMock = vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate') ? jsonResponse(directResult('https://cdn.example/p.png')) : pngResponse())
    vi.stubGlobal('fetch', fetchMock)
    const snapshot = await ctx.imageGeneration.generate({
      ...REQUEST,
      aspectRatio: '3:4',
      model,
      imageSize,
    }).result
    const body = requestBody(fetchMock)
    expect(body).toMatchObject({ model, aspectRatio: pixels })
    expect(body).not.toHaveProperty('imageSize')
    expect(snapshot.model).toBe(model)
    expect(snapshot.imageSize).toBe(imageSize)
  })

  it('rejects gpt-image-2-vip without an imageSize before any fetch', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(ctx.imageGeneration.generate({
      ...REQUEST,
      model: 'gpt-image-2-vip',
    }).result).rejects.toThrow(/gpt-image-2-vip requires imageSize/u)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('omits imageSize entirely for a standard request', async () => {
    const fetchMock = vi.fn(async (input: string | URL) =>
      String(input).endsWith('/generate') ? jsonResponse(directResult('https://cdn.example/p.png')) : pngResponse())
    vi.stubGlobal('fetch', fetchMock)
    const snapshot = await ctx.imageGeneration.generate({ ...REQUEST, model: 'nano-banana-fast' }).result
    expect(requestBody(fetchMock)).not.toHaveProperty('imageSize')
    expect(snapshot.imageSize).toBeUndefined()
  })

  it('rejects an unsupported size before any fetch', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(ctx.imageGeneration.generate({
      ...REQUEST,
      imageSize: '8K' as never,
    }).result).rejects.toThrow(/imageSize must be one of 1K \/ 2K \/ 4K/u)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('imageGeneration raw vendor failure body', () => {
  const FAILED_BODY = '{"status":"failed","error":"excessive system load"}'

  it('keeps the raw body of a task the vendor declares failed beside its extracted message', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => String(input).endsWith('/generate')
      ? jsonResponse({ id: 'failed-task' }) : jsonResponse({ status: 'failed', error: 'excessive system load' })))
    const snapshot = await ctx.imageGeneration.generate({ ...REQUEST, replyType: 'async', maxAttempts: 1 }).result
    expect(snapshot.slots[0]).toMatchObject({
      status: 'failed', taskId: 'failed-task', errorCode: 'vendor-task-failed',
      error: '图片生成任务失败',
      errorDetail: 'excessive system load', errorRaw: FAILED_BODY,
    })
  })

  it('truncates an oversized raw failure body', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => String(input).endsWith('/generate')
      ? jsonResponse({ id: 'long-task' }) : jsonResponse({ status: 'failed', error: 'x'.repeat(3_000) })))
    const snapshot = await ctx.imageGeneration.generate({ ...REQUEST, replyType: 'async', maxAttempts: 1 }).result
    const raw = snapshot.slots[0]?.errorRaw
    expect(raw).toHaveLength(2_001)
    expect(raw?.endsWith('…')).toBe(true)
  })

  it('keeps the raw body of a resumed task the vendor declares failed', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ status: 'failed', error: 'excessive system load' })))
    const snapshot = await ctx.imageGeneration.resume({ taskId: 'task-9', model: 'gpt-image-2.5' }).result
    expect(snapshot.slots[0]).toMatchObject({ status: 'failed', taskId: 'task-9', errorRaw: FAILED_BODY })
  })
})
