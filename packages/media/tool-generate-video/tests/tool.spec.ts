import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { TestAttachments } from './attachments.ts'
import { ToolCallId, createUserMessage } from '@deepseek-ai/dsh-llm'
import type { Message } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as ToolGenerateVideo from '@deepseek-ai/dsh-tool-generate-video'

const VIDEO = Uint8Array.of(0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d)
const GENERATE_URL = 'https://video.example/generate'
const RESULT_URL = 'https://video.example/result'
let callCounter = 0

const json = (value: unknown): Response => new Response(JSON.stringify(value), {
  status: 200,
  headers: { 'content-type': 'application/json' },
})

describe('generate_video', () => {
  let ctx: Context
  let fiber: Awaited<ReturnType<Context['plugin']>>
  let attachments: TestAttachments

  beforeEach(async () => {
    ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    attachments = new TestAttachments(ctx)
    fiber = await ctx.plugin(ToolGenerateVideo, {
      apiKey: 'test-key',
      baseUrl: GENERATE_URL,
      resultUrl: RESULT_URL,
      pollIntervalMs: 1,
    })
  })

  afterEach(async () => {
    await fiber.dispose()
    await ctx.fiber.dispose()
    vi.unstubAllGlobals()
  })

  const call = (args: unknown, messages?: readonly Message[]) => executeToolFixture(ctx, {
    signal: new AbortController().signal,
    callId: ToolCallId(`video-${++callCounter}`),
    name: 'generate_video',
    arguments: args,
    ...(messages === undefined ? {} : {
      agent: { session: { deriveMessages: () => messages } } as NonNullable<Parameters<typeof ctx.tools.execute>[0]['agent']>,
    }),
  })

  it('registers and unregisters the tool with its owning fiber', async () => {
    expect(ctx.tools.schemas().map(schema => schema.name)).toContain('generate_video')
    await fiber.dispose()
    expect(ctx.tools.schemas().map(schema => schema.name)).not.toContain('generate_video')
    fiber = await ctx.plugin(ToolGenerateVideo, { apiKey: 'test-key' })
  })

  it('keeps the videoGeneration Remote without registering the model tool when registerTool is false', async () => {
    await fiber.dispose()
    fiber = await ctx.plugin(ToolGenerateVideo, {
      apiKey: 'test-key',
      baseUrl: GENERATE_URL,
      resultUrl: RESULT_URL,
      registerTool: false,
    })
    expect(ctx.tools.schemas().map(schema => schema.name)).not.toContain('generate_video')
  })

  it('submits defaults, persists the returned MP4, and exposes durable presentation metadata', async () => {
    const fetchMock = vi.fn(async (input: string | URL, _init?: RequestInit) => String(input) === GENERATE_URL
      ? json({ status: 'succeeded', results: [{ url: 'https://cdn.example/video.mp4' }] })
      : new Response(VIDEO, { headers: { 'content-type': 'video/mp4' } }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await call({ prompt: '一只纸飞机穿过云层' })

    expect(result.isError).toBe(false)
    if (result.isError) throw new Error('expected success')
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string)).toEqual({
      prompt: '一只纸飞机穿过云层',
      aspectRatio: 'portrait',
      resolution: '768p',
      duration: 5,
      model: 'minimax-h3',
      promptSkill: true,
      replyType: 'async',
    })
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({ Authorization: 'Bearer test-key' })
    expect(attachments.saved).toEqual(VIDEO)
    expect(result.value).toMatchObject({
      prompt: '一只纸飞机穿过云层',
      model: 'minimax-h3', inputMode: 'references', promptSkill: true,
      aspectRatio: '9:16',
      resolution: '768p',
      duration: 5,
      video: { attachmentId: 'video-id', name: 'minimax-h3.mp4', bytes: VIDEO.byteLength },
    })
    expect(result.meta).toEqual({
      model: 'minimax-h3', prompt: '一只纸飞机穿过云层', inputMode: 'references', promptSkill: true,
      aspectRatio: '9:16',
      resolution: '768p',
      duration: 5,
      files: [{ attachmentId: 'video-id', name: 'minimax-h3.mp4', bytes: VIDEO.byteLength }],
    })
  })

  it('polls an asynchronous job until it succeeds', async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url === GENERATE_URL) return json({ id: 'job-1', status: 'running' })
      if (url === `${RESULT_URL}?id=job-1`) return json({ status: 'succeeded', results: [{ url: 'https://cdn.example/final.mp4' }] })
      return new Response(VIDEO)
    })
    vi.stubGlobal('fetch', fetchMock)
    expect((await call({ prompt: '海边日落', aspectRatio: '9:16', duration: 8 })).isError).toBe(false)
    expect(fetchMock.mock.calls.map(entry => String(entry[0]))).toEqual([
      GENERATE_URL,
      `${RESULT_URL}?id=job-1`,
      'https://cdn.example/final.mp4',
    ])
  })

  it('rejects unsupported 1080p duration before vendor I/O', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const result = await call({ prompt: '长镜头', resolution: '1080p', duration: 11 })
    expect(result.isError).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(result.content).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'text', text: expect.stringContaining('1080p duration') as string }),
    ]))
  })

  it('rejects non-MP4 downloads without publishing an attachment', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => String(input) === GENERATE_URL
      ? json({ results: [{ url: 'https://cdn.example/not-video' }] })
      : new Response('not an mp4')))
    const result = await call({ prompt: '错误下载' })
    expect(result.isError).toBe(true)
    expect(attachments.saved).toBeUndefined()
  })

  it.each([
    [null, 'JSON object'],
    [{ id: 42 }, 'invalid task or result fields'],
    [{ results: [{ url: false }] }, 'invalid task or result fields'],
    [{ status: 'violation', id: 'refused', error: 'content rejected' }, 'vendor violation'],
    [{ status: 'succeeded', id: 'complete' }, 'no downloadable video URL'],
  ])('settles unusable vendor responses without polling', async (response, error) => {
    const fetchMock = vi.fn(async () => json(response))
    vi.stubGlobal('fetch', fetchMock)
    const result = await call({ prompt: '纸飞机' })
    expect(result.isError).toBe(true)
    expect(result.content.some(block => block.type === 'text' && block.text.includes(error))).toBe(true)
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(attachments.saved).toBeUndefined()
  })

  it.each([
    [Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }), 'fetch failed'],
    [new Error('socket hang up'), 'submission outcome is unknown'],
  ])('separates unreachable providers from unknown submit outcomes', async (cause, text) => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed', { cause }) }))
    const result = await call({ prompt: '纸飞机' })
    expect(result.isError).toBe(true)
    expect(result.content.some(block => block.type === 'text' && block.text.includes(text))).toBe(true)
    expect(attachments.saved).toBeUndefined()
  })

  it.each([3, 15])('submits Wan at %s seconds with its own ratio and resolution', async (duration) => {
    const fetchMock = vi.fn(async (input: string | URL, _init?: RequestInit) => String(input) === GENERATE_URL
      ? json({ status: 'succeeded', results: [{ url: 'https://cdn.example/video.mp4' }] }) : new Response(VIDEO))
    vi.stubGlobal('fetch', fetchMock)
    const result = await call({ model: 'wan-3.0', prompt: '商品展示', aspectRatio: '1:1', resolution: '1080p', duration })
    expect(result.isError).toBe(false)
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string)).toEqual({
      model: 'wan-3.0', prompt: '商品展示', aspectRatio: '1:1', resolution: '1080p', duration, replyType: 'async',
    })
  })

  it.each([
    { duration: 2 }, { duration: 16 }, { resolution: '768p' }, { promptSkill: true },
    { referenceImageUrls: Array.from({ length: 11 }, () => 'https://example.com/image.png') },
    { referenceAudioUrls: Array.from({ length: 6 }, () => 'https://example.com/audio.mp3') },
  ])('rejects unsupported Wan settings before submitting: %j', async (options) => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect((await call({ model: 'wan-3.0', prompt: '商品展示', ...options })).isError).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([4, 12])('submits Agnes at %s seconds in 2k with a canonical ratio', async (duration) => {
    const fetchMock = vi.fn(async (input: string | URL, _init?: RequestInit) => String(input) === GENERATE_URL
      ? json({ status: 'succeeded', results: [{ url: 'https://cdn.example/video.mp4' }] }) : new Response(VIDEO))
    vi.stubGlobal('fetch', fetchMock)
    const result = await call({ model: 'agnes-video-2.5', prompt: '商品展示', resolution: '2k', duration })
    expect(result.isError).toBe(false)
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string)).toEqual({
      model: 'agnes-video-2.5', prompt: '商品展示', aspectRatio: '9:16', resolution: '2k', duration, replyType: 'async',
    })
  })

  it.each([
    { duration: 3 }, { duration: 13 }, { resolution: '480p' }, { promptSkill: true },
    { referenceImageUrls: Array.from({ length: 6 }, () => 'https://example.com/image.png') },
    { referenceAudioUrls: Array.from({ length: 4 }, () => 'https://example.com/audio.mp3') },
  ])('rejects unsupported Agnes settings before submitting: %j', async (options) => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect((await call({ model: 'agnes-video-2.5', prompt: '商品展示', ...options })).isError).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('sends a Session-visible reference MP4 with image references and explicit audio policy', async () => {
    const source = { attachmentId: AttachmentId('reference-video'), name: 'source.mp4', bytes: VIDEO.byteLength }
    vi.spyOn(attachments, 'readFileStream').mockImplementation(async function* () { yield VIDEO })
    const fetchMock = vi.fn(async (input: string | URL, _init?: RequestInit) => String(input) === GENERATE_URL
      ? json({ status: 'succeeded', results: [{ url: 'https://cdn.example/video.mp4' }] }) : new Response(VIDEO))
    vi.stubGlobal('fetch', fetchMock)
    const result = await call({ model: 'wan-3.0', prompt: '商品展示', duration: 15,
      referenceVideoAttachmentId: source.attachmentId, referenceImageUrls: ['https://example.com/product.png'], startSeconds: 0, requireAudio: false,
    }, [createUserMessage({ content: [{ type: 'file', attachment: source }], source: { kind: 'user' } })])
    expect(result.isError).toBe(false)
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string)).toMatchObject({
      model: 'wan-3.0', resolution: '720p', duration: 15, images: ['https://example.com/product.png'],
      videos: [{ url: `data:video/mp4;base64,${Buffer.from(VIDEO).toString('base64')}`, startSeconds: 0, requireAudio: false }],
    })
  })

  it('rejects a reference video absent from the current user message', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect((await call({ model: 'wan-3.0', prompt: '商品展示', referenceVideoAttachmentId: 'another-session' })).isError).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('enforces paired frames and excludes independent references', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect((await call({ prompt: '商品展示', firstFrame: 'https://example.com/first.png' })).isError).toBe(true)
    expect((await call({ prompt: '商品展示', firstFrame: 'https://example.com/first.png', lastFrame: 'https://example.com/last.png', referenceAudioUrls: ['https://example.com/a.mp3'] })).isError).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('uses only the latest direct user request images and honors an explicit empty list', async () => {
    const oldImage: ImageAttachmentRef = {
      attachmentId: AttachmentId('old-image'), mediaType: 'image/png', bytes: 3, width: 1, height: 1,
    }
    const image: ImageAttachmentRef = { ...oldImage, attachmentId: AttachmentId('current-image') }
    const read = vi.spyOn(attachments, 'readImage').mockImplementation(async ref => ({ ref, data: Uint8Array.of(1, 2, 3) }))
    const fetchMock = vi.fn(async (input: string | URL, _init?: RequestInit) => String(input) === GENERATE_URL
      ? json({ results: [{ url: 'https://cdn.example/video.mp4' }] }) : new Response(VIDEO))
    vi.stubGlobal('fetch', fetchMock)
    const history = [
      createUserMessage({ content: [{ type: 'image', attachment: oldImage }], source: { kind: 'user' } }),
      createUserMessage({ content: [{ type: 'image', attachment: image }], source: { kind: 'user' } }),
    ]
    expect((await call({ prompt: '纸飞机' }, history)).isError).toBe(false)
    expect(read.mock.calls.map(([ref]) => ref.attachmentId)).toEqual(['current-image'])
    const submitted: unknown = JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string)
    expect(submitted).toMatchObject({ images: ['data:image/png;base64,AQID'] })
    read.mockClear()
    const next = [...history, createUserMessage({ content: [{ type: 'text', text: '生成无参考图的视频' }], source: { kind: 'user' } })]
    expect((await call({ prompt: '海边' }, next)).isError).toBe(false)
    expect((await call({ prompt: '海边', referenceImageUrls: [] }, history)).isError).toBe(false)
    expect(read).not.toHaveBeenCalled()
  })
})
