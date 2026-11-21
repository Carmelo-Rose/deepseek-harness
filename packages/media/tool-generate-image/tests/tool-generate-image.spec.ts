import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { AttachmentId, AttachmentStore } from '@deepseek-ai/dsh-attachment'
import type { ImageAttachmentRef, SaveImageAttachment, StoredImageAttachment } from '@deepseek-ai/dsh-attachment'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import ImageGenerationService, { IMAGE_REFERENCE_COUNT_MODEL_MESSAGE } from '@deepseek-ai/dsh-image-generation'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as ToolGenerateImage from '@deepseek-ai/dsh-tool-generate-image'

const testToolSignal = new AbortController().signal
const API_KEY_ENV = 'GENERATE_IMAGE_TEST_KEY'
const BASE_URL = 'https://mono-image.example'

let ctx: Context
let fiber: Awaited<ReturnType<Context['plugin']>>
let serviceFiber: Awaited<ReturnType<Context['plugin']>>
let savedImages: SaveImageAttachment[]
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
    savedImages.push(input)
    const index = savedCount++
    return {
      attachmentId: AttachmentId(`sha256:${String(index).padStart(64, '0')}`),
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

let counter = 0

function call(
  name: string,
  args: unknown,
  extra: { agent?: unknown } = {},
): ReturnType<typeof executeToolFixture> {
  return executeToolFixture(ctx, {
    signal: testToolSignal,
    callId: ToolCallId(`call-${++counter}`),
    name,
    arguments: args,
    ...extra.agent === undefined ? {} : { agent: extra.agent as never },
  })
}

const jsonResponse = (value: unknown): Response =>
  new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } })

const pngResponse = (): Response =>
  new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/png' } })

const directResult = (url: string): Record<string, unknown> => ({ results: [{ url }] })

const generateVendor = (): ReturnType<typeof vi.fn> => vi.fn(async (input: string | URL, _init?: RequestInit) => {
  const url = new URL(String(input))
  if (url.pathname === '/v1/api/generate') return jsonResponse(directResult('https://cdn.example/out.png?slot=1'))
  return pngResponse()
})

beforeEach(async () => {
  ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(MemoryStore)
  process.env[API_KEY_ENV] = 'sk-test'
  serviceFiber = await ctx.plugin(ImageGenerationService, {
    baseUrl: BASE_URL,
    apiKeyEnv: API_KEY_ENV,
    pollIntervalMs: 1,
  })
  fiber = await ctx.plugin(ToolGenerateImage, {})
  savedImages = []
  savedCount = 0
})

afterEach(async () => {
  await fiber.dispose()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(process.env, API_KEY_ENV)
})

describe('generate_image schema', () => {
  it('requires only prompt and exposes the aspectRatio/variants enums', () => {
    const schema = ctx.tools.schemas().find(s => s.name === 'generate_image')
    expect(schema).toBeDefined()
    const parameters = schema!.parameters as {
      properties: Record<string, { enum?: unknown[] }>
      required?: string[]
    }
    expect(parameters.required).toEqual(['prompt'])
    expect(Object.keys(parameters.properties).sort()).toEqual(['aspectRatio', 'imageSize', 'model', 'prompt', 'referenceImageUrls', 'variants'])
    expect(parameters.properties.model?.enum).toEqual(['nano-banana-2.1'])
    expect(parameters.properties.imageSize?.enum).toEqual(['2K', '4K'])
    expect(parameters.properties.aspectRatio?.enum).toEqual(['1:1', '3:4', '9:16', '4:3', '16:9'])
    expect(parameters.properties.variants?.enum).toEqual([1, 2, 4, 6, 8])
  })
})

describe('generate_image is HMR-safe', () => {
  it('unregisters the tool when the owning fiber is disposed', async () => {
    expect(ctx.tools.schemas().map(s => s.name)).toContain('generate_image')
    await fiber.dispose()
    expect(ctx.tools.schemas().map(s => s.name)).not.toContain('generate_image')
    // Re-plug for the shared afterEach dispose.
    fiber = await ctx.plugin(ToolGenerateImage, {})
  })
})

describe('generate_image execute()', () => {
  it('defaults an explicit Nano Banana 2.1 call to HD 2K', async () => {
    const fetchMock = generateVendor()
    vi.stubGlobal('fetch', fetchMock)
    expect((await call('generate_image', { prompt: 'a cat', model: 'nano-banana-2.1' })).isError).toBe(false)
    const request = fetchMock.mock.calls.find(([input]) => new URL(String(input)).pathname === '/v1/api/generate')
    expect(request).toBeDefined()
    expect(JSON.parse((request as [string | URL, RequestInit])[1].body as string))
      .toMatchObject({ model: 'nano-banana-2.1', imageSize: '2K' })
  })

  it.each(['2K', '4K'])('sends Nano Banana 2.1 at %s to the vendor', async (imageSize) => {
    const fetchMock = generateVendor()
    vi.stubGlobal('fetch', fetchMock)
    const out = await call('generate_image', { prompt: 'a cat', model: 'nano-banana-2.1', imageSize })
    expect(out.isError).toBe(false)
    const request = fetchMock.mock.calls.find(([input]) => new URL(String(input)).pathname === '/v1/api/generate')
    expect(request).toBeDefined()
    const init = (request as [string | URL, RequestInit])[1]
    expect(JSON.parse(init.body as string)).toMatchObject({ model: 'nano-banana-2.1', imageSize })
  })

  it.each([{ model: 'unsupported' }, { imageSize: '8K' }])('rejects unsupported selections %j', async (selection) => {
    const fetchMock = generateVendor()
    vi.stubGlobal('fetch', fetchMock)
    expect((await call('generate_image', { prompt: 'a cat', ...selection })).isError).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('generates with tool defaults and returns attachment references', async () => {
    const fetchMock = generateVendor()
    vi.stubGlobal('fetch', fetchMock)

    const out = await call('generate_image', { prompt: '一只坐在窗台上的橘猫' })
    expect(out.isError).toBe(false)
    if (out.isError) throw new Error('expected success')
    expect(out.concludesTurn).toBeUndefined()
    expect(out.value).toEqual({
      prompt: '一只坐在窗台上的橘猫',
      aspectRatio: '1:1',
      variants: 1,
      images: [{
        attachmentId: `sha256:${'0'.repeat(63)}0`,
        mediaType: 'image/png',
        width: 512,
        height: 512,
        bytes: 3,
      }],
      failedSlots: [],
    })
    const body = JSON.parse((fetchMock.mock.calls[0]?.[1] as { body?: string } | undefined)?.body as string) as Record<string, unknown>
    expect(body).toEqual({
      model: 'gpt-image-2.5',
      prompt: '一只坐在窗台上的橘猫',
      images: [],
      aspectRatio: '1:1',
      replyType: 'json',
    })
  })

  it('keeps meta small: attachment ids and slot facts only, never data URLs', async () => {
    vi.stubGlobal('fetch', generateVendor())
    const out = await call('generate_image', { prompt: 'p', aspectRatio: '16:9', variants: 2 })
    expect(out.isError).toBe(false)
    expect(out.meta).toEqual({
      aspectRatio: '16:9',
      variants: 2,
      images: [
        { attachmentId: `sha256:${'0'.repeat(64)}`, mediaType: 'image/png', width: 512, height: 512, bytes: 3 },
        { attachmentId: `sha256:${'0'.repeat(63)}1`, mediaType: 'image/png', width: 512, height: 512, bytes: 3 },
      ],
      failedSlots: [],
    })
    expect(JSON.stringify(out.meta)).not.toContain('data:')
  })

  it('fans one 8-slot request out to eight images', async () => {
    vi.stubGlobal('fetch', generateVendor())
    const out = await call('generate_image', { prompt: 'p', variants: 8 })
    expect(out.isError).toBe(false)
    if (out.isError) throw new Error('expected success')
    const value = out.value as { images: unknown[]; failedSlots: unknown[] }
    expect(value.images).toHaveLength(8)
    expect(value.failedSlots).toEqual([])
    expect((out.meta as { variants: number }).variants).toBe(8)
  })

  it('renders a text summary with counts, sizes, and failure reasons', async () => {
    let generateCount = 0
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = new URL(String(input))
      if (url.pathname === '/v1/api/generate') {
        generateCount += 1
        if (generateCount === 1) return jsonResponse(directResult('https://cdn.example/ok.png'))
        return new Response('down', { status: 503 })
      }
      return pngResponse()
    }))
    const out = await call('generate_image', { prompt: 'p', variants: 2 })
    expect(out.isError).toBe(false)
    if (out.isError) throw new Error('expected success')
    const value = out.value as {
      images: unknown[]
      failedSlots: Array<{ error: string; errorSource?: string; errorDetail?: string }>
    }
    expect(value.images).toHaveLength(1)
    expect(value.failedSlots[0]?.error).toContain('503')
    expect(value.failedSlots[0]?.errorSource).toBe('vendor')
    expect(value.failedSlots[0]?.errorDetail).toBeUndefined()
    const text = out.content.filter(b => b.type === 'text').map(b => (b as { text?: string }).text).join('')
    expect(text).toContain('已生成 1/2 张图片')
    expect(text).toContain('512x512 png')
    expect(text).toContain('503')
  })

  it('forwards explicit referenceImageUrls to the vendor body', async () => {
    const fetchMock = generateVendor()
    vi.stubGlobal('fetch', fetchMock)
    const out = await call('generate_image', {
      prompt: 'p',
      referenceImageUrls: ['https://img.example/a.png', 'https://img.example/b.png'],
    })
    expect(out.isError).toBe(false)
    const body = JSON.parse((fetchMock.mock.calls[0]?.[1] as { body?: string } | undefined)?.body as string) as Record<string, unknown>
    expect(body.images).toEqual(['https://img.example/a.png', 'https://img.example/b.png'])
  })

  it('edits each reference with the same prompt and keeps a failed image at its source index', async () => {
    const prompt = '每张图分别改成白底，保留商品'
    const urls = [
      'https://img.example/a.png', 'https://img.example/b.png', 'https://img.example/c.png', 'https://img.example/d.png',
    ]
    const bodies: { prompt?: string; images?: string[] }[] = []
    let generates = 0
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input))
      if (url.pathname !== '/v1/api/generate') return pngResponse()
      generates += 1
      bodies.push(JSON.parse((init as { body?: string } | undefined)?.body as string) as { prompt?: string; images?: string[] })
      if (generates >= 2 && generates <= 4) return new Response('down', { status: 503 })
      return jsonResponse(directResult('https://cdn.example/out.png'))
    }))
    const out = await call('generate_image', { prompt, referenceImageUrls: urls, variants: 4 })
    expect(out.isError).toBe(false)
    if (out.isError) throw new Error('expected success')
    const value = out.value as {
      variants: number
      perImage?: boolean
      images: unknown[]
      failedSlots: Array<{ index: number }>
    }
    expect(value.perImage).toBe(true)
    expect(value.variants).toBe(4)
    expect(value.images).toHaveLength(3)
    expect(value.failedSlots.map(slot => slot.index)).toEqual([1])
    const mapped = out.value as {
      images: Array<{ sourceIndex?: number }>
      sources?: Array<{ sourceIndex: number; state: string }>
    }
    expect(mapped.images.map(image => image.sourceIndex)).toEqual([0, 2, 3])
    expect(mapped.sources?.map(source => source.state)).toEqual(['succeeded', 'failed', 'succeeded', 'succeeded'])
    expect(mapped.sources?.map(source => source.sourceIndex)).toEqual([0, 1, 2, 3])
    expect(bodies.every(body => body.prompt === prompt && body.images?.length === 1)).toBe(true)
    expect(bodies.map(body => body.images?.[0])).toEqual([
      urls[0], urls[1], urls[1], urls[1], urls[2], urls[3],
    ])
    const text = out.content.filter(block => block.type === 'text').map(block => (block as { text?: string }).text).join('')
    expect(text).toContain('第 1 张：')
    expect(text).toContain('第 2 张：')
    expect(text).toContain('第 3 张：')
    expect(text).toContain('第 4 张：')
  })

  it('keeps an explicit poster joint when it also says to retain every product', async () => {
    const fetchMock = generateVendor()
    vi.stubGlobal('fetch', fetchMock)
    const urls = ['https://img.example/a.png', 'https://img.example/b.png', 'https://img.example/c.png']
    const out = await call('generate_image', {
      prompt: '把这三个商品放进同一张海报，三个商品都要保留，背景为纯白色。',
      referenceImageUrls: urls,
      variants: 1,
    })
    expect(out.isError).toBe(false)
    const value = out.value as { perImage?: boolean; variants?: number }
    expect(value.perImage).toBeUndefined()
    expect(value.variants).toBe(1)
    const bodies = fetchMock.mock.calls
      .filter(([input]) => new URL(String(input)).pathname === '/v1/api/generate')
      .map(([, init]) => JSON.parse((init as { body?: string }).body as string) as { images?: string[] })
    expect(bodies).toHaveLength(1)
    expect(bodies[0]?.images).toEqual(urls)
  })

  it('keeps a poster and a two-version request as one joint reference', async () => {
    const fetchMock = generateVendor()
    vi.stubGlobal('fetch', fetchMock)
    const urls = ['https://img.example/a.png', 'https://img.example/b.png', 'https://img.example/c.png']
    const poster = await call('generate_image', { prompt: '参考三图合成一张海报', referenceImageUrls: urls })
    const versions = await call('generate_image', {
      prompt: '合成海报分别出两版', referenceImageUrls: urls, variants: 2,
    })
    expect(poster.isError).toBe(false)
    expect(versions.isError).toBe(false)
    const bodies = fetchMock.mock.calls
      .filter(([input]) => new URL(String(input)).pathname === '/v1/api/generate')
      .map(([, init]) => JSON.parse((init as { body?: string }).body as string) as { images?: string[]; prompt?: string })
    expect(bodies).toHaveLength(3)
    expect(bodies[0]?.images).toEqual(urls)
    expect(bodies[1]?.prompt).toBe('合成海报分别出两版')
    expect(bodies[1]?.images).toEqual(urls)
    expect((versions as { value?: { perImage?: boolean } }).value?.perImage).toBeUndefined()
  })

  it('does not generate when an each-image edit also asks for a combined result', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const out = await call('generate_image', {
      prompt: '每张图分别改成白底，再合成一张海报',
      referenceImageUrls: ['https://img.example/a.png', 'https://img.example/b.png'],
    })
    expect(out.isError).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(out.content.map(block => (block.type === 'text' ? block.text : '')).join('')).toContain('ask_user_question')
  })

  it('edits each ordinary image once when variants equals the source count', async () => {
    const fetchMock = generateVendor()
    vi.stubGlobal('fetch', fetchMock)
    const urls = ['https://img.example/a.png', 'https://img.example/b.png']
    const out = await call('generate_image', { prompt: '改背景', referenceImageUrls: urls, variants: 2 })
    expect(out.isError).toBe(false)
    if (out.isError) throw new Error('expected success')
    const value = out.value as { perImage?: boolean; variants: number; images: Array<{ sourceIndex?: number }> }
    expect(value.perImage).toBe(true)
    expect(value.variants).toBe(2)
    expect(value.images.map(image => image.sourceIndex)).toEqual([0, 1])
    const bodies = fetchMock.mock.calls
      .filter(([input]) => new URL(String(input)).pathname === '/v1/api/generate')
      .map(([, init]) => JSON.parse((init as { body?: string }).body as string) as { images?: string[]; prompt?: string })
    expect(bodies).toHaveLength(2)
    expect(bodies.map(body => body.images)).toEqual([[urls[0]], [urls[1]]])
    expect(bodies.every(body => body.prompt === '改背景')).toBe(true)
  })

  it('asks to match variants and does not call the vendor when an ordinary edit differs', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const urls = ['https://img.example/a.png', 'https://img.example/b.png']
    const out = await call('generate_image', { prompt: '改背景', referenceImageUrls: urls, variants: 1 })
    expect(out.isError).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(out.content.map(block => (block.type === 'text' ? block.text : '')).join('')).toContain(IMAGE_REFERENCE_COUNT_MODEL_MESSAGE)
    const wide = await call('generate_image', { prompt: '改背景', referenceImageUrls: urls, variants: 4 })
    expect(wide.isError).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('keeps an explicit same-poster request joint when the total differs from the source count', async () => {
    const fetchMock = generateVendor()
    vi.stubGlobal('fetch', fetchMock)
    const urls = ['https://img.example/a.png', 'https://img.example/b.png']
    const out = await call('generate_image', {
      prompt: '把这两个商品放进同一张海报', referenceImageUrls: urls, variants: 4,
    })
    expect(out.isError).toBe(false)
    const value = out.value as { perImage?: boolean; variants?: number }
    expect(value.perImage).toBeUndefined()
    expect(value.variants).toBe(4)
    const bodies = fetchMock.mock.calls
      .filter(([input]) => new URL(String(input)).pathname === '/v1/api/generate')
      .map(([, init]) => JSON.parse((init as { body?: string }).body as string) as { images?: string[] })
    expect(bodies).toHaveLength(4)
    expect(bodies.every(body => JSON.stringify(body.images) === JSON.stringify(urls))).toBe(true)
  })

  it('asks when a version count is not an explicit joint reference', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const urls = ['https://img.example/a.png', 'https://img.example/b.png']
    for (const prompt of ['分别出两版', '改背景，分别出两版', '用第一张的模特换到第二张，分别出两版']) {
      const out = await call('generate_image', { prompt, referenceImageUrls: urls, variants: 2 })
      expect(out.isError).toBe(true)
      expect(out.content.map(block => (block.type === 'text' ? block.text : '')).join('')).toContain('ask_user_question')
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('keeps a shared reference joint when it also asks for versions', async () => {
    const fetchMock = generateVendor()
    vi.stubGlobal('fetch', fetchMock)
    const urls = ['https://img.example/a.png', 'https://img.example/b.png']
    const out = await call('generate_image', {
      prompt: '这几张共同参考，分别出两版', referenceImageUrls: urls, variants: 4,
    })
    expect(out.isError).toBe(false)
    const value = out.value as { perImage?: boolean; variants?: number }
    expect(value.perImage).toBeUndefined()
    expect(value.variants).toBe(4)
    const bodies = fetchMock.mock.calls
      .filter(([input]) => new URL(String(input)).pathname === '/v1/api/generate')
      .map(([, init]) => JSON.parse((init as { body?: string }).body as string) as { images?: string[] })
    expect(bodies).toHaveLength(4)
    expect(bodies.every(body => JSON.stringify(body.images) === JSON.stringify(urls))).toBe(true)
  })

  it('does not call later images after one each-image request fails to start', async () => {
    let generates = 0
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = new URL(String(input))
      if (url.pathname !== '/v1/api/generate') return pngResponse()
      generates += 1
      return jsonResponse(directResult('https://cdn.example/out.png'))
    }))
    const out = await call('generate_image', {
      prompt: '每张图分别改成白底，保留商品',
      variants: 4,
      referenceImageUrls: [
        'https://img.example/a.png', '/tmp/local.png', 'https://img.example/c.png', 'https://img.example/d.png',
      ],
    })
    expect(out.isError).toBe(false)
    if (out.isError) throw new Error('expected the mapped failure')
    const value = out.value as {
      images: Array<{ sourceIndex?: number }>
      failedSlots: Array<{ index: number }>
      sources?: Array<{ sourceIndex: number; state: string }>
    }
    expect(generates).toBe(1)
    expect(value.images.map(image => image.sourceIndex)).toEqual([0])
    expect(value.failedSlots.map(slot => slot.index)).toEqual([1])
    expect(value.sources?.map(source => [source.sourceIndex, source.state])).toEqual([
      [0, 'succeeded'],
      [1, 'failed'],
      [2, 'not-run'],
      [3, 'not-run'],
    ])
    const text = out.content.filter(block => block.type === 'text').map(block => (block as { text?: string }).text).join('')
    expect(text).toContain('第 3 张：未执行')
    expect(text).toContain('第 4 张：未执行')
  })

  it('reuses the latest user session images as references when referenceImageUrls is omitted', async () => {
    const ref: ImageAttachmentRef = {
      attachmentId: AttachmentId(`sha256:${'a'.repeat(64)}`),
      mediaType: 'image/png',
      bytes: 3,
      width: 1,
      height: 1,
    }
    const fetchMock = generateVendor()
    vi.stubGlobal('fetch', fetchMock)
    const agent = {
      session: {
        deriveMessages: () => [{
          role: 'user',
          content: [{ type: 'text', text: '用这张图' }, { type: 'image', attachment: ref }],
        }],
      },
    }
    const out = await call('generate_image', { prompt: 'p' }, { agent })
    expect(out.isError).toBe(false)
    const body = JSON.parse((fetchMock.mock.calls[0]?.[1] as { body?: string } | undefined)?.body as string) as Record<string, unknown>
    expect(body.images).toEqual(['data:image/png;base64,AQID'])
  })

  it('surfaces kernel request validation failures as tool errors without fetching', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const out = await call('generate_image', { prompt: 'p', referenceImageUrls: ['/tmp/local.png'] })
    expect(out.isError).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(out.content.map(b => (b.type === 'text' ? b.text : '')).join('')).toContain('http(s) or data URL')
  })

  it('surfaces an unconfigured vendor baseUrl as a tool error', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await serviceFiber.dispose()
    await ctx.plugin(ImageGenerationService, { apiKeyEnv: API_KEY_ENV, pollIntervalMs: 1 })
    await fiber.dispose()
    fiber = await ctx.plugin(ToolGenerateImage, {})
    const out = await call('generate_image', { prompt: 'p' })
    expect(out.isError).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(out.content.map(b => (b.type === 'text' ? b.text : '')).join('')).toContain('baseUrl')
  })

  it('classifies as concurrency-safe and presents calls and results', () => {
    const tool = ctx.tools.get('generate_image')
    expect(tool?.isConcurrencySafe?.({ prompt: 'x' })).toBe(true)
    expect(tool?.presentCall?.({ prompt: '一只猫' })).toEqual({
      card: 'generic',
      title: '生成图片',
      kind: 'other',
      rawInput: '一只猫',
    })
    const longPrompt = '猫'.repeat(100)
    const longCall = tool?.presentCall?.({ prompt: longPrompt }) as { rawInput?: string } | undefined
    expect(longCall?.rawInput).toHaveLength(81)
    expect(tool?.presentResult?.({ prompt: 'x' }, {
      content: [],
      isError: false,
      meta: {
        images: [{ attachmentId: 'sha256:a', mediaType: 'image/png', width: 512, height: 512, bytes: 3 }],
        failedSlots: [],
      },
    })).toEqual({
      card: 'generic',
      title: '生成图片结果',
      content: [{ type: 'text', text: '已生成 1/1 张图片\n512x512 png' }],
    })
  })
})
